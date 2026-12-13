import { setTimeout as delay } from "node:timers/promises";
import { MAX_SCORE, ROUNDS, SUPABASE_ANON_KEY, SUPABASE_URL } from "../src/config.js";
import { createGameClient } from "../src/gcs-client.js";

const PAGE_SIZE = 200;
const TOP_LIMIT = 100;
const SEND_INTERVAL_MS = 50;
const ROUND_COUNT = ROUNDS.filter((round) => round.limit !== null).length;
const PLAYER_ID = /^[A-Za-z0-9_.:@-]{1,64}$/;
const LEGACY_ID = /^[A-Za-z0-9_.:@-]{1,121}$/;

async function readSource(table, select, order) {
  let total;
  const rows = [];
  do {
    const url = new URL(`/rest/v1/${table}`, SUPABASE_URL);
    url.search = new URLSearchParams({ select, order, limit: PAGE_SIZE, offset: rows.length });
    const response = await fetch(url, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Prefer: "count=exact",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`${table} 읽기 실패 (HTTP ${response.status})`);

    const count = Number(response.headers.get("Content-Range")?.match(/\/(\d+)$/)?.[1]);
    const page = await response.json();
    total ??= count;
    if (!Number.isSafeInteger(count) || count !== total ||
        !Array.isArray(page) || rows.length + page.length > total ||
        (rows.length < total && page.length === 0)) {
      throw new Error(`${table} 전체 조회 실패: 페이지 또는 원본 개수가 변경됐습니다.`);
    }
    rows.push(...page);
  } while (rows.length < total);
  return rows;
}

function prepareRow(row) {
  const { id, player_id: playerId, score, nickname, rounds, created_at: createdAt } = row;
  const errors = [];
  const metadata = { nickname, rounds, legacy: true };
  if (typeof id !== "string" || !LEGACY_ID.test(id)) errors.push("기록 ID");
  if (typeof playerId !== "string" || !PLAYER_ID.test(playerId)) errors.push("기기 ID");
  if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) errors.push("점수");
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) errors.push("등록 시각");
  if (typeof nickname !== "string" || !nickname.trim()) errors.push("닉네임");
  if (!Array.isArray(rounds) || rounds.length !== ROUND_COUNT ||
      rounds.some((round) => !Number.isInteger(round) || round < 0) ||
      rounds.reduce((sum, round) => sum + round, 0) !== score) {
    errors.push("라운드 점수");
  }
  if (Buffer.byteLength(JSON.stringify(metadata)) > 1024) errors.push("메타데이터 크기");
  return { errors, body: JSON.stringify({ playerId, requestId: `legacy-${id}`, score, metadata }) };
}

async function migrate(client, source) {
  const jobs = [];
  const ids = new Set();
  for (const [index, row] of source.entries()) {
    if (ids.has(row.id)) throw new Error("원본 조회 중 기록 ID가 중복됐습니다.");
    ids.add(row.id);

    const { errors, body } = prepareRow(row);
    if (errors.length) {
      console.error(`건너뜀: 원본 ${index + 1}번째 행 (${errors.join(", ")})`);
    } else {
      jobs.push({ number: index + 1, body });
    }
  }

  // 이전 요청의 커밋 응답까지 기다리고, 서버 ID 순서를 원본과 일치시킨다.
  let submitted = 0;
  for (const job of jobs) {
    if (submitted > 0) await delay(SEND_INTERVAL_MS);
    try {
      await client.submitScore(job.body);
      submitted++;
    } catch (error) {
      throw new Error(`원본 ${job.number}번째 행 제출 중단 (완료 ${submitted}건): ${error.message}`);
    }
  }
  console.log(`원본 ${source.length}건 · 플레이어 ${new Set(source.map((row) => row.player_id)).size}명 · 제출 완료 ${submitted}건 · 건너뜀 ${source.length - jobs.length}건`);
}

async function verify(client, source) {
  const leaders = await readSource(
    "leaderboard", "player_id,nickname,score,created_at", "score.desc,created_at.asc,player_id.asc",
  );
  // 뷰에서 점수·시각까지 같으면 원본의 id 순서로 결정한다.
  const best = new Map();
  for (const [index, row] of source.entries()) {
    const previous = best.get(row.player_id);
    if (!previous || row.score > previous.score) best.set(row.player_id, { score: row.score, index });
  }
  const tieGroups = new Map();
  for (const row of leaders) {
    const key = JSON.stringify([row.score, row.created_at]);
    if (!tieGroups.has(key)) tieGroups.set(key, []);
    tieGroups.get(key).push(row);
  }
  const expected = [...tieGroups.values()].flatMap((group) => {
    return group.sort((a, b) => {
      const sourceIndex = (row) => best.get(row.player_id)?.index ?? source.length;
      return sourceIndex(a) - sourceIndex(b);
    });
  });

  const { rankings } = await client.getRankings(undefined, TOP_LIMIT);
  const actual = new Map(rankings.map((row) => [row.playerId, row]));
  const expectedIds = new Set(expected.map((row) => row.player_id));
  const seenRanks = new Set(rankings.map((row) => row.rank));
  let differences = 0;

  for (const row of rankings) {
    if (!expectedIds.has(row.playerId)) {
      console.error(`공통 서버 ${row.rank}위: 원본에 없는 플레이어`);
      differences++;
    }
  }

  for (const [index, row] of expected.entries()) {
    const rank = index + 1;
    let current = actual.get(row.player_id);
    if (!current && rankings.length === TOP_LIMIT &&
        typeof row.player_id === "string" && PLAYER_ID.test(row.player_id)) {
      // GET /rankings는 페이지 이동을 지원하지 않아 상위 100명 밖은 me로 조회한다.
      await delay(SEND_INTERVAL_MS);
      ({ me: current } = await client.getRankings(row.player_id, 1));
      if (current) seenRanks.add(current.rank);
    }
    const fields = [];
    if (!current) {
      fields.push("누락");
    } else {
      if (current.rank !== rank) fields.push(`순위 ${rank} → ${current.rank}`);
      if (current.score !== row.score) fields.push(`최고점 ${row.score} → ${current.score}`);
      if (current.metadata?.nickname !== row.nickname) fields.push("닉네임 불일치");
    }
    if (fields.length) {
      console.error(`원본 ${rank}위: ${fields.join(" · ")}`);
      differences++;
    }
  }

  let lastRank = 0;
  for (const rank of seenRanks) lastRank = Math.max(lastRank, rank);
  if (seenRanks.size < lastRank) {
    console.error(`공통 서버 순위에서 원본에 없는 행 ${lastRank - seenRanks.size}개 확인`);
    differences += lastRank - seenRanks.size;
  }
  console.log(`원본 랭킹 ${expected.length}명 · 확인한 공통 서버 순위 ${seenRanks.size}개 · 차이 ${differences}건`);
  if (differences) process.exitCode = 1;
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  const { GCS_BASE_URL: baseUrl, GCS_GAME_KEY: gameKey } = process.env;
  if (extra.length || !["migrate", "verify"].includes(mode) || !baseUrl || !gameKey) {
    throw new Error("GCS_BASE_URL과 GCS_GAME_KEY를 설정하고 migrate 또는 verify를 지정하세요.");
  }
  const client = createGameClient({ baseUrl, gameKey });
  const source = await readSource(
    "rankings", "id::text,player_id,nickname,score,rounds,created_at", "created_at.asc,id.asc",
  );
  if (mode === "migrate") await migrate(client, source);
  else await verify(client, source);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
