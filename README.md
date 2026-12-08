# File

관리자 전용 파일 업로드/삭제, 관리자가 만든 방문자 계정의 로그인 및 파일 다운로드를 제공하는 Express 앱입니다.

## 영구 저장 방식

파일과 앱 데이터(파일 목록, 방문자 계정, 동의 방문 기록)는 Cloudflare R2 객체 스토리지에 저장합니다. Render 인스턴스의 임시 파일 시스템에는 업로드 중인 파일 본문이 저장되지 않으며, 완료된 파일은 R2에 보관되므로 Render 재시작/재배포 후에도 유지됩니다.

## Render 환경변수

Render 서비스의 **Environment**에 아래 값을 설정해야 합니다.

- `ADMIN_PASSWORD`: 관리자 비밀번호(12자 이상)
- `SESSION_SECRET`: 세션 서명용 임의의 긴 비밀값(최소 32자). 배포 후 변경하지 마세요.
- `R2_ENDPOINT`: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
- `R2_ACCESS_KEY_ID`: R2 전용 API 토큰의 Access Key ID
- `R2_SECRET_ACCESS_KEY`: R2 전용 API 토큰의 Secret Access Key
- `R2_BUCKET`: 생성한 R2 버킷 이름

Cloudflare R2에서 버킷을 만들고 해당 버킷에 대한 읽기/쓰기 권한만 가진 S3 API 토큰을 발급하세요. 비밀 키는 GitHub 코드에 넣지 말고 Render 환경변수에만 입력하세요.

R2 버킷의 **Settings → CORS Policy**에 다음 정책을 추가하세요. 배포 주소가 바뀌면 `AllowedOrigins`도 실제 관리자 페이지 주소로 바꿔야 합니다.

```json
[
  {
    "AllowedOrigins": ["https://qr-connect-mxki.onrender.com"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

## 업로드 용량

앱에서 별도의 파일 크기 제한을 두지 않으며 브라우저가 R2로 직접 멀티파트 업로드합니다. 파일 본문이 Render 서버를 통과하지 않아 Render의 일반 업로드 요청 크기/시간 제한 영향을 줄입니다. 파일은 64 MiB 단위(최대 3개 동시 전송)로 나뉘며 큰 파일은 파트 크기를 자동으로 키웁니다. 다만 완전한 무제한은 아닙니다. R2의 객체 최대 크기(5 TiB), 계정 저장 용량/요금, 브라우저·네트워크 한계가 적용됩니다.

## 계정 및 접근 권한

- 관리자 비밀번호로 관리자 화면에 로그인합니다.
- 방문자 회원가입은 제공하지 않습니다.
- 관리자가 생성한 아이디와 비밀번호만 방문자 로그인이 가능합니다.
- 로그인한 사용자만 파일 목록을 확인하고 다운로드할 수 있습니다.
- 파일 업로드/삭제와 방문자 계정 관리는 관리자 권한으로만 가능합니다.

## 배포

GitHub 변경사항을 기본 브랜치에 반영하면 Render가 자동 배포합니다. R2 환경변수를 먼저 설정하지 않으면 서버가 보안을 위해 시작되지 않습니다. 기존 `ADMIN_PASSWORD`는 그대로 유지할 수 있습니다.

## 주의

- 업로드된 파일은 관리자 화면에서 삭제할 때 R2에서도 삭제됩니다.
- 방문자 계정과 파일 목록은 R2에 저장됩니다.
- 로그인 세션은 서버 재시작 후 만료될 수 있으며 다시 로그인하면 됩니다.
- 현재 앱은 방문 동의 기록을 최대 최근 500건까지 저장합니다.
