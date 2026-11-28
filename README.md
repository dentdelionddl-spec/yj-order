# YJ ORDER — 용저우 Y&J 공장 오더문의 랜딩

스레드(mising.man) 트래픽 → 랜딩 → 기준 필터링 폼 → Supabase 저장.
깃허브 저장소 → Vercel 자동 배포 → /api 서버리스 함수가 Supabase에 읽고 쓴다. 브라우저 코드에는 서비스 롤 키를 넣지 않는다.

## 파일

- index.html : 랜딩 + 최소수량 계산기 + 문의 폼 (단일 파일, 빌드 없음)
- admin.html : 내부 관리자. 목록·상세·통계·수정·삭제
- api/inquiry.js : 폼 → Supabase 1행. 필수값 검증, 허니팟, IP당 1분 5회 제한
- api/visit.js : 일별 방문 · 폼 시작 (`yj_visit_bump`)
- api/survey.js : 완료 화면의 '알게 된 경로'
- api/orders.js : 관리자 목록 · 수정 · 소프트 삭제
- api/img.js : 비공개 Storage 이미지를 같은 출처로 중계
- lib/ : 서비스 롤 호출, 행 변환, 설문 서명
- supabase/migrations/20261128053000_yj_supabase_cutover.sql : 배포 **전**에 SQL 에디터에서 실행. 이 저장소는 SQL을 적용하지 않는다.
- package.json : `"type": "module"`, `npm test` (`node --test`)

## 배포 전

1. Supabase 프로젝트 `ddl` (`https://adigccfynizkaijnqrhq.supabase.co`) SQL 에디터에서 위 마이그레이션을 실행한다. 프로덕션이 아직 노션에 쓰고 있어도 라이브 사이트는 그대로다. 바꾸는 데이터는 Supabase의 2026-11-11 방문 중복 행뿐이다.
2. Vercel 프로젝트 `yj-order`에 아래 환경변수를 넣은 뒤 **이 코드**를 배포한다. 변수가 없거나 SQL이 아직이면 `POST /api/inquiry`가 실패하고 새 문의가 빠진다.
   - `SUPABASE_URL` = `https://adigccfynizkaijnqrhq.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY` = 서비스 롤 키 (`sb_secret_…` 또는 예전 JWT). 서버만.
   - `SURVEY_SECRET` = `openssl rand -hex 32` 로 만든 새 값. 노션 토큰을 재사용하지 않는다.
   - `LEGACY_SURVEY_SECRET` = 지금 프로덕션 `NOTION_TOKEN`과 같은 문자열. 이미 열려 있는 완료 화면용. 하루 정도 뒤에 지운다.
   - `SLACK_WEBHOOK_URL`, `ADMIN_KEY` = 기존 값
   - `META_PIXEL_ID` = 선택. 현재는 비어 있다.
3. `sb_secret_` / `sb_publishable_` 키는 `apikey` 헤더로만 보낸다. `Authorization: Bearer`는 `eyJ`로 시작하는 예전 JWT에만 붙인다.
4. 새 배포가 트래픽을 받은 뒤 테스트 문의가 Supabase에 들어오면 `NOTION_TOKEN`을 지운다. 그 전에 지우면 현재 프로덕션이 깨진다. 이 코드는 `NOTION_TOKEN`을 읽지 않는다.

## 데이터

- `notion.oem_inquiries_yj`, `notion.visit_stats_yj`. `notion` 스키마는 Data API에 노출하지 않는다.
- `public` 뷰와 `yj_next_inquiry_no()`, `yj_visit_bump()` 는 `service_role`만. RLS는 켜 두고 정책은 없다.
- 삭제는 `deleted_at`. 행과 Storage 파일은 남긴다. 복구: `UPDATE notion.oem_inquiries_yj SET deleted_at = NULL WHERE notion_page_id = '...'`.
- 오더번호는 넣을 때 `YYYYMMDD-YJ-` + 문의번호(2자리, KST)로 한 번에 기록한다. 시퀀스가 먼저 올라가고 insert가 실패하면 번호는 빈다.
- 첨부는 `notion-files/oem_inquiries_yj/<uuid>/<file>` (비공개 버킷 `notion-files`). `files_storage[].path` 는 `notion-files/` 접두사를 붙인 그 키다. 관리자 목록의 `images` 는 `/api/img?path&exp&sig` (HMAC, 약 1시간)이다. `key=` 로는 열리지 않는다. 서명은 `IMG_SIGNING_SECRET` 이 있으면 그 값, 없으면 `ADMIN_KEY` 에서 서버가 만든 키. 헤더 `x-admin-key` 는 그대로 쓸 수 있다. 업로드가 실패해도 문의는 저장된다.

### 등급 자동 판정

- A : MOQ 충족 + (실물 샘플 또는 도식화 보유) + 총 수량 500장 이상
- C : MOQ 미달 이거나 보유 자료 없음
- B : 나머지

## 유입 경로 구분

`utm_source` / `src` / 리퍼러를 메타광고 · 스레드 · 인스타 · 직접입력 · 기타로 나눠 저장한다. 같은 호스트에서 온 방문은 집계하지 않는다.
