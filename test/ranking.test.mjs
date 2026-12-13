import assert from "node:assert/strict";
import { test } from "node:test";
import { createGameClient } from "../src/gcs-client.js";
import { preparePlay } from "../src/ranking.js";

const config = { baseUrl: "https://example.test", gameKey: "test-key" };

test("503의 Retry-After만큼 기다리고 같은 점수 본문을 보낸다", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    requests.push({ body, time: performance.now() });
    if (requests.length === 1) {
      return new Response(null, { status: 503, headers: { "Retry-After": "1" } });
    }
    return Response.json({ score: 42 });
  });

  const body = JSON.stringify({ playerId: "player", requestId: "play", score: 42 });
  assert.deepEqual(await createGameClient(config).submitScore(body), { score: 42 });
  assert.equal(requests.length, 2);
  assert.ok(requests[1].time - requests[0].time >= 995);
  assert.deepEqual(requests.map((request) => request.body), [body, body]);
});

test("응답 유실 후 수동 재시도에서 본문을 보존하고 성공한 제출은 되풀이하지 않는다", async (t) => {
  const bodies = [];
  let failRead = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "./game-server-config.json") return Response.json(config);
    if (url.endsWith("/scores")) {
      bodies.push(options.body);
      if (bodies.length <= 3) throw new TypeError("Connection lost");
      return Response.json({ score: 42 });
    }
    if (bodies.length < 4) return Response.json({ me: null });
    if (failRead) return new Response(null, { status: 500 });
    return Response.json({ me: { score: 42, rank: 1 } });
  });

  const play = {
    playerId: "player",
    nickname: "테스트",
    score: 42,
    rounds: [2, 4, 6, 10, 20],
  };
  const record = preparePlay(play);
  await assert.rejects(record, /Connection lost/);
  play.nickname = "바뀐 닉네임";
  play.rounds.reverse();
  await assert.rejects(record, /500/);
  failRead = false;
  const result = await record();

  assert.equal(bodies.length, 4);
  assert.equal(new Set(bodies).size, 1);
  assert.deepEqual(JSON.parse(bodies[0]).metadata, {
    nickname: "테스트",
    rounds: [2, 4, 6, 10, 20],
  });
  assert.equal(result.best, 42);
  assert.equal(result.rank, 1);
  assert.equal(result.isNewHigh, true);
});
