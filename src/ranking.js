import { MAX_SCORE, ROUNDS } from "./config.js";
import { createGameClient } from "./gcs-client.js";

let clientPromise;
function gameClient() {
  clientPromise ??= fetch("./game-server-config.json")
    .then((response) => {
      if (!response.ok) throw new Error("랭킹 설정을 불러올 수 없습니다.");
      return response.json();
    })
    .then((config) => {
      if (!config.baseUrl || !config.gameKey) {
        throw new Error("랭킹 설정이 비어 있습니다.");
      }
      return createGameClient(config);
    })
    .catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  return clientPromise;
}

const PID_KEY = "bogle4th_pid";

// UUID v4. crypto.randomUUID는 secure context(https/localhost) 전용이라
// http 실기기 테스트에서 undefined → getRandomValues, 최후엔 Math.random 폴백.
function uuidv4() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0"));
    return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h
      .slice(6, 8)
      .join("")}-${h.slice(8, 10).join("")}-${h.slice(10, 16).join("")}`;
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// 첫 진입 시 player_id 생성·저장. 이게 계정 역할을 한다.
export function ensurePlayerId() {
  let id = null;
  try {
    id = localStorage.getItem(PID_KEY);
  } catch {}
  if (!id) {
    id = uuidv4();
    try {
      localStorage.setItem(PID_KEY, id);
    } catch {}
  }
  return id;
}

const SCORED_ROUND_COUNT = ROUNDS.filter((r) => r.limit != null).length;

function validate(score, rounds) {
  return (
    Number.isInteger(score) &&
    score >= 0 &&
    score <= MAX_SCORE &&
    rounds.length === SCORED_ROUND_COUNT &&
    rounds.every((value) => Number.isInteger(value) && value >= 0) &&
    rounds.reduce((sum, value) => sum + value, 0) === score
  );
}

// 결과 화면의 재시도 버튼도 이 함수를 재사용한다.
export function preparePlay({ playerId, nickname, score, rounds }) {
  if (!validate(score, rounds)) return async () => ({ ok: false });
  const body = JSON.stringify({
    playerId,
    requestId: uuidv4(),
    score,
    metadata: { nickname, rounds },
  });
  let before;
  let saved = false;

  return async () => {
    const client = await gameClient();
    if (before === undefined) before = (await client.getRankings(playerId, 1)).me;
    if (!saved) {
      await client.submitScore(body);
      saved = true;
    }
    const { me } = await client.getRankings(playerId, 1);
    return {
      ok: true,
      score,
      best: me.score,
      rank: me.rank,
      prevBest: before?.score,
      prevRank: before?.rank,
      isNewHigh: !before || score > before.score,
    };
  };
}

export async function board(playerId, limit) {
  const client = await gameClient();
  return client.getRankings(playerId, limit);
}

// 최소 욕설 필터 (플레이스홀더 — 실제 배포 전 목록 보강)
const BADWORDS = ["시발", "씨발", "병신", "fuck", "shit"];
export function cleanNickname(raw) {
  let s = (raw || "").trim().slice(0, 30);
  for (const w of BADWORDS) {
    if (s.toLowerCase().includes(w)) s = s.replace(new RegExp(w, "gi"), "**");
  }
  return s || "주방알바";
}
