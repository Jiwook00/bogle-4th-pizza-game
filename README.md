# 보글하우스 4주년 · 피자 자르기

주방 알바가 되어 손님이 주문한 개수만큼 피자를 최대한 공평하게 잘라내는 5라운드 아케이드 게임.
바닐라 JS + Canvas로 만든 정적 웹 게임.

레포: [https://github.com/Jiwook00/bogle-4th-pizza-game](https://github.com/Jiwook00/bogle-4th-pizza-game)

## 실행

ES 모듈이라 `file://`로는 안 열림. 정적 서버 필요:

```bash
python3 -m http.server 8777
# → http://localhost:8777
```

모바일 실기 테스트는 같은 와이파이에서 `http://<맥-IP>:8777`

### 랭킹 연결

[공통 게임 서버](https://github.com/Jiwook00/game-common-server/blob/main/docs/connect-a-game.md)에 게임을 등록하고, 브라우저가 접속할 주소를 허용 출처에 넣는다. 로컬에서는 `http://localhost:8777`을 등록한다. 피자 게임은 점수 내림차순(`desc`)이고 상한은 633점이다.

발급받은 게임 키를 환경 변수 `GCS_GAME_KEY`에 설정한 후 아래 명령을 실행한다.

```bash
GCS_BASE_URL=http://localhost:3000 python3 scripts/configure-ranking.py
```

`game-server-config.json`은 Git에서 제외되며 브라우저에 제공된다. 관리자 토큰 대신 게임 키를 사용한다. 설정 없이도 플레이할 수 있다.

## 배포

**Cloudflare Pages**에서 GitHub의 `main`을 배포한다. 배포 명령은 랭킹 설정 파일을 생성한다.

- Framework preset: `None`
- Build command: `python3 scripts/configure-ranking.py`
- Build output directory: `/` (루트)

Production의 **Variables and Secrets**에 `GCS_BASE_URL=https://game-server.dwook.co`와 `GCS_GAME_KEY`를 넣는다. 게임 서버의 허용 출처는 `https://bogle-4th-pizza-game.pages.dev`다. Preview에 랭킹을 연결할 경우 Preview 전용 게임 키와 실제 Preview 출처를 사용한다. [Cloudflare Pages 빌드 설정](https://developers.cloudflare.com/pages/configuration/build-configuration/)

`stats.html`의 방문·시작·완주 집계는 Supabase를 계속 사용한다. 페이지 하단 참가자 수와 최고점은 이전 Supabase 랭킹의 기록이다.

### 기존 랭킹 이관

Node.js 22에서 아래 명령을 실행한다. 점수와 순위를 비교할 수 있도록 원본에 새 점수가 들어오지 않는 시간에 진행하고, 공통 서버의 새 게임에 이관한 후 운영 사이트를 연결한다.

```bash
export GCS_BASE_URL=https://game-server.dwook.co
export GCS_GAME_KEY='<발급받은 피자 게임 키>'
node scripts/migrate-rankings.mjs migrate
node scripts/migrate-rankings.mjs verify
```

`migrate`는 Supabase에서 등록 시각과 기록 ID 순서로 읽고 한 건씩 제출한다. 원본 ID로 요청 ID를 만들므로 중단됐을 때 같은 게임 키로 다시 실행할 수 있다. 점수나 형식이 유효하지 않은 행은 원본에서의 순번과 사유를 출력하고 건너뛴다.

`verify`는 원본의 순위, 최고점, 닉네임을 비교하고 차이가 있으면 종료 코드 1을 반환한다. 출력에는 닉네임 대신 영향을 받은 순위와 비교 항목이 표시된다. 공통 서버는 상위 100명까지 조회할 수 있으며, 그 아래는 원본의 기기 ID별 `me`로 확인한다. 상위 100명과 마지막으로 확인한 순위 범위를 모두 벗어난 대상 서버 전용 플레이어는 API로 열거할 수 없다.

## 구조

| 파일                | 역할                                                           |
| ------------------- | -------------------------------------------------------------- |
| `src/config.js`     | **콘텐츠/설정 한 곳** — 팔레트·라운드·메뉴/손님 이름·점수 상수 |
| `src/geometry.js`   | 피자(원) 다각형 근사, 직선 절단, 면적/무게중심                 |
| `src/scoring.js`    | 공평도(최소÷최대)·시간계수·보너스·구멍 처리, 표정 매핑         |
| `src/input.js`      | 포인터/마우스 추적, 첫 포인터만, 취기 손떨림                   |
| `src/characters.js` | 표정 4종 얼굴 렌더                                             |
| `src/audio.js`      | WebAudio 합성 효과음 5종 + iOS 언락                            |
| `src/render.js`     | 배경·조각·궤적·리액션 + 라운드별 피자 이미지 clip 렌더         |
| `src/game.js`       | 상태 머신·라운드 흐름·리액션 타이밍 비트                       |
| `src/ranking.js`    | 기기 ID와 닉네임, 한 판의 제출 본문, 랭킹 조회                 |
| `src/gcs-client.js` | 공통 게임 서버 요청과 재시도                                   |
| `src/analytics.js`  | 운영 사이트의 Supabase 퍼널 이벤트                             |
| `src/main.js`       | DOM 화면 오케스트레이션 + 인트로 컷신(사장님 둘) 재생          |

### assets

| 경로                             | 용도                                     |
| -------------------------------- | ---------------------------------------- |
| `assets/pizza2/*.png`            | 라운드별 실제 메뉴 피자/케이크 top-down  |
| `assets/boss-a.png` `boss-b.png` | 인트로 컷신 사장님 둘                    |
| `assets/intro-scene-bg.png`      | 인트로 배경(바 벽·선반)                  |
| `assets/intro-scene-front.png`   | 인트로 전경(바 카운터 상판, 하반신 가림) |

## 콘텐츠 수정

라운드/메뉴/톤은 `src/config.js` 한 파일에서 관리:

- `ROUNDS[].pizza` / `ROUNDS[].image` — 라운드별 메뉴 이름 + 이미지 경로
- `GUEST_NAMES` — 매장 단골 손님 이름
- `GRADES[].comment` — 캐릭터 목소리 코멘트 톤

인트로 사장님 대사는 `src/main.js`의 `INTRO` 배열.

## 남은 작업

- [ ] 효과음 톤 튜닝 (현재 합성음)
- [ ] 실기기 터치 테스트 (레티나 좌표는 수정 완료)
