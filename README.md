# 환경음 자막 라이저

오디오 파일의 음량, 피치, 주파수 대역 에너지를 분석하여 "가나다라마바사아자차카타파하" 자막을 실시간으로 애니메이션하는 웹 애플리케이션입니다.

## 프로젝트 구조

```
.
├── backend/          # Python FastAPI + librosa 백엔드
│   ├── main.py
│   └── requirements.txt
└── frontend/         # React + TypeScript + Vite 프론트엔드
    ├── src/
    │   ├── App.tsx
    │   └── main.tsx
    ├── index.html
    ├── package.json
    └── vite.config.ts
```

## 설치 및 실행

### 백엔드 실행

```powershell
cd "C:\Users\dk\Desktop\ambience visualization"

# 가상환경 생성 및 활성화
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 의존성 설치
pip install -r backend\requirements.txt

# 서버 실행
python backend\main.py
```

백엔드는 `http://localhost:8000`에서 실행됩니다.

### 프론트엔드 실행

```powershell
cd frontend

# 의존성 설치
npm install

# 개발 서버 실행
npm run dev
```

프론트엔드는 `http://localhost:5173`에서 실행됩니다.

## 사용 방법

1. 백엔드와 프론트엔드를 모두 실행합니다.
2. 브라우저에서 `http://localhost:5173`에 접속합니다.
3. "오디오 파일 선택" 버튼을 클릭하여 오디오 파일을 업로드합니다.
4. 분석이 완료되면 오디오 플레이어가 표시됩니다.
5. 재생 버튼을 누르면 자막이 오디오에 맞춰 실시간으로 애니메이션됩니다.

## 기능

- **음량(RMS)**: 전체 자막 크기에 반영
- **피치(Peak Frequency)**: 자막 색상과 수직 움직임에 반영
- **주파수 대역 에너지**: 저음/중음/고음 대역이 각각 다른 자막에 반영되어 개별적으로 크기가 변함

## 기술 스택

- **백엔드**: FastAPI, librosa, numpy
- **프론트엔드**: React, TypeScript, Vite, Canvas API
