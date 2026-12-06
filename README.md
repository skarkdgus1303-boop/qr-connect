# QR CONNECT Premium Dashboard

## 포함 기능
- 관리자 비밀번호 로그인 (Render 환경변수 `ADMIN_PASSWORD`, 12자 이상)
- 실시간 방문 알림 (Socket.IO)
- QR 코드 생성 및 PNG 저장
- 전체/오늘/모바일/PC 방문 통계
- 최근 7일 방문 그래프
- 기기/브라우저 분포
- 방문 기록 검색 및 날짜 필터
- 동의 기반 기기 정보 기록

## 배포
1. GitHub 저장소의 기존 `server.js`, `package.json`, `render.yaml`을 교체합니다.
2. `public/index.html`, `public/visit.html`을 업로드합니다.
3. Render의 `ADMIN_PASSWORD` 환경변수는 기존 값을 유지합니다 (12자 이상).
4. Render 자동 배포가 완료되면 `https://qr-connect-mxki.onrender.com/`에 접속합니다.

## 개인정보
방문자가 안내를 확인하고 체크박스로 동의한 경우에만 브라우저가 제공하는 기기 유형, 대략적인 OS/브라우저, 언어, 화면 크기, 접속 시각을 기록합니다. 정확한 기기 모델, IMEI, 전화번호, GPS, 연락처, 사진은 수집하지 않습니다.

## 저장 관련 주의
기록은 최대 500건까지 `visits.json`에 저장됩니다. Render Free 인스턴스의 로컬 파일은 재배포/재시작 시 유지되지 않을 수 있습니다. 영구 보관이 필요한 경우 영속 디스크나 외부 데이터베이스가 필요합니다.
