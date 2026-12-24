# SugarLog

입력칸 하나에 대충 적으면 체중·혈당·약·주사 기록으로 나눠 저장해 주는 개인 건강 기록 웹앱.
기획은 [docs/PLAN.md](docs/PLAN.md), 현재는 **1단계(MVP)** 까지 구현되어 있다.

## 지금 되는 것

- 한 줄 입력 → 여러 건으로 나눠 기록 (예: `아침약 먹고 몸무게 87.9`)
- 체중, 혈당(공복/식후), 혈압, 약(시간대·봉지 수·건너뜀), 주사(용량·부위)
- 시간 표현: `어제 아침에`, `2시간 전`, `그저께 저녁`, `오후 3시 반`, `월요일` → 늦은 기록으로 표시
- 같은 약 중복 기록, 체중 급변, 범위 밖 수치는 저장 전에 확인
- `아침약 먹었나?` 같은 질문은 기록하지 않고 답함
- 오늘 체크리스트(한 번 눌러 기록), 다음 주사일, 남은 약
- 기록 목록, 수정/삭제/되돌리기, 종류 바꾸기
- 처방 등록, 시간대 기본 시각, 전체 데이터 내보내기(JSON/CSV)
- 로그인 (첫 계정은 자유 가입, 이후는 초대 코드)

아직 없는 것(다음 단계): AI 분류, 기분·증상 척도, 알림, 그래프, 생리주기, 병원 예약, 의료진 공유.
분류하지 못한 문장은 **메모**로 저장되고 원문은 항상 보존된다.

## 구조

```
src/parser/   문장 해석 (순수 함수, AI 없음) ─ split → classify → time/숫자/약
src/server/   Cloudflare Worker (Hono) + D1
src/web/      React 화면
src/shared/   서버·화면 공용 타입
migrations/   D1 스키마
test/         해석기 테스트
```

## 내 컴퓨터에서 실행

```bash
npm install
```

```bash
npm run db:local
```

```bash
npm run dev
```

http://localhost:8787 을 열고 첫 계정을 만든다.

```bash
npm test
```

## Cloudflare에 올리기 (무료 플랜, 결제 수단 등록 불필요)

1. Cloudflare 로그인

```bash
npx wrangler login
```

2. 데이터베이스 만들기 → 출력된 `database_id`를 `wrangler.jsonc`에 붙여 넣기

```bash
npx wrangler d1 create sugarlog
```

3. 테이블 만들기

```bash
npm run db:remote
```

4. 배포

```bash
npm run deploy
```

5. 배포된 주소에서 **바로 첫 계정을 만든다.** 첫 계정만 초대 코드 없이 가입되고, 그 뒤로는 가입이 닫힌다.

다른 사람을 초대하려면 초대 코드를 설정한다.

```bash
npx wrangler secret put INVITE_CODE
```

휴대폰·태블릿에서는 브라우저 메뉴의 "홈 화면에 추가"로 앱처럼 쓸 수 있다.
