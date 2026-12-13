// game-common-server의 /scores, /rankings API를 사용하는 브라우저 클라이언트.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function retryTime(header) {
  const now = Date.now();
  if (header && /^\d+$/.test(header)) return now + Number(header) * 1000;
  const date = Date.parse(header);
  // 서버의 기본 503 재시도 간격. CORS로 헤더를 읽을 수 없는 경우에도 적용한다.
  return Number.isFinite(date) ? Math.max(now, date) : now + 1000;
}

export function createGameClient({ baseUrl, gameKey }) {
  const base = baseUrl.replace(/\/+$/, "");
  let retryAt = 0;

  async function call(path, init) {
    for (let attempt = 0; attempt < 3; attempt++) {
      while (Date.now() < retryAt) {
        await sleep(Math.min(retryAt - Date.now(), 2 ** 31 - 1));
      }
      let response;
      try {
        response = await fetch(`${base}${path}`, {
          ...init,
          headers: {
            "X-Game-Key": gameKey,
            ...(init?.body ? { "Content-Type": "application/json" } : {}),
          },
          signal: AbortSignal.timeout?.(8000),
        });
        // 본문 수신 중 연결이 끊긴 경우에도 같은 요청으로 재시도한다.
        if (response.ok) return await response.json();
      } catch (error) {
        if (attempt === 2) throw error;
        await sleep(1000 * (attempt + 1));
        continue;
      }

      if (response.status === 503) {
        retryAt = Math.max(
          retryAt,
          retryTime(response.headers.get("Retry-After")),
        );
        if (attempt < 2) continue;
      }
      throw new Error(`게임 서버 응답 오류 (${response.status})`);
    }
  }

  return {
    // 게임이 직렬화한 본문을 그대로 보낸다. 자동·수동 재시도에서 새 ID를 만들지 않는다.
    submitScore: (body) => call("/scores", { method: "POST", body }),
    getRankings(playerId, limit) {
      const query = new URLSearchParams({ limit });
      if (playerId !== undefined) query.set("playerId", playerId);
      return call(`/rankings?${query}`);
    },
  };
}
