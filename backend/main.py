from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import uvicorn
import numpy as np
from typing import List, Dict, Any
import io
import tempfile
import os
import traceback
import json
from datetime import datetime
from pathlib import Path
import soundfile as sf
from scipy.signal import stft
import sys

# Windows PowerShell UTF-8 인코딩 설정
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except AttributeError:
        # Python < 3.7
        import codecs
        sys.stdout = codecs.getwriter('utf-8')(sys.stdout.buffer, 'strict')


app = FastAPI(title="Ambience Visualization Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def estimate_pitch_autocorr(y_frame: np.ndarray, sr: int, min_freq: float = 80.0, max_freq: float = 2000.0) -> float:
    """
    Autocorrelation을 사용한 피치 추정 (더 정확함)
    """
    if len(y_frame) < 2:
        return 0.0
    
    # Autocorrelation
    autocorr = np.correlate(y_frame, y_frame, mode='full')
    autocorr = autocorr[len(autocorr)//2:]
    
    # 최소/최대 주기 샘플 수
    min_period = int(sr / max_freq)
    max_period = int(sr / min_freq)
    
    if max_period >= len(autocorr):
        max_period = len(autocorr) - 1
    
    if min_period >= max_period:
        return 0.0
    
    # 피크 찾기 (최소 주기 이후에서)
    search_range = autocorr[min_period:max_period]
    if len(search_range) == 0:
        return 0.0
    
    peak_idx = np.argmax(search_range) + min_period
    if peak_idx == 0:
        return 0.0
    
    pitch = sr / peak_idx
    return float(clamp(pitch, min_freq, max_freq))


def clamp(v: float, min_val: float, max_val: float) -> float:
    return max(min_val, min(max_val, v))


def extract_features(
    y: np.ndarray,
    sr: int,
    hop_length: int = 512,
    n_fft: int = 2048,
) -> List[Dict[str, Any]]:
    """
    오디오에서 프레임 단위 특징(RMS, 피치, 대역별 에너지)을 추출.
    피치 추정은 autocorrelation을 사용하여 더 정확하게 계산합니다.
    """
    # STFT (복소 스펙트럼): shape = (freq_bins, frames)
    f, t, Zxx = stft(
        y,
        fs=sr,
        nperseg=n_fft,
        noverlap=n_fft - hop_length,
        padded=False,
        boundary=None,
    )

    mag = np.abs(Zxx)  # (freq_bins, frames)

    # RMS: 프레임별 에너지의 제곱평균제곱근
    rms = np.sqrt(np.mean(mag**2, axis=0))  # (frames,)

    # 주파수 축
    freqs = f  # (freq_bins,)

    # 대역 인덱스 (저/중/고)
    low_band = (0, 500)
    mid_band = (500, 2000)
    high_band = (2000, 6000)

    def band_indices(band):
        return np.where((freqs >= band[0]) & (freqs < band[1]))[0]

    low_idx = band_indices(low_band)
    mid_idx = band_indices(mid_band)
    high_idx = band_indices(high_band)

    features: List[Dict[str, Any]] = []
    num_frames = mag.shape[1]

    # 피치 추정을 위한 프레임 윈도우 크기
    frame_size = n_fft

    for i in range(num_frames):
        spectrum = mag[:, i]
        
        # RMS
        frame_rms = float(rms[i])
        
        # Peak frequency (스펙트럼에서 최대 에너지 주파수)
        if spectrum.sum() <= 0:
            peak_freq = 0.0
        else:
            peak_bin = int(np.argmax(spectrum))
            peak_freq = float(freqs[peak_bin])
        
        # 피치 추정 (autocorrelation 사용)
        frame_start = int(i * hop_length)
        frame_end = min(frame_start + frame_size, len(y))
        if frame_end > frame_start:
            y_frame = y[frame_start:frame_end]
            pitch = estimate_pitch_autocorr(y_frame, sr)
        else:
            pitch = 0.0
        
        # 대역별 에너지
        low_energy = float(spectrum[low_idx].mean()) if low_idx.size > 0 else 0.0
        mid_energy = float(spectrum[mid_idx].mean()) if mid_idx.size > 0 else 0.0
        high_energy = float(spectrum[high_idx].mean()) if high_idx.size > 0 else 0.0

        features.append(
            {
                "time": float(t[i]),
                "rms": frame_rms,
                "peak_freq": peak_freq,  # 스펙트럼 피크 주파수
                "pitch": pitch,  # 실제 피치 (autocorrelation)
                "low_band": low_energy,
                "mid_band": mid_energy,
                "high_band": high_energy,
            }
        )

    return features


@app.post("/analyze")
async def analyze_audio(file: UploadFile = File(...)):
    """
    업로드된 오디오 파일 전체를 분석해 프레임별 특징을 반환.
    """
    temp_path = None
    try:
        print(f"[INFO] Received file: {file.filename}, type: {file.content_type}")

        # 임시 파일로 저장
        suffix = os.path.splitext(file.filename)[1] if file.filename else ".tmp"
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            content = await file.read()
            tmp.write(content)
            temp_path = tmp.name

        print(f"[INFO] Attempting to load audio: {temp_path}")

        # soundfile은 wav/flac/ogg 등은 바로 지원하지만,
        # mp3는 시스템에 따라 지원되지 않을 수 있음.
        # mp3에서 실패하면 한 번 더 시도해 보고, 그래도 안 되면 에러 반환.
        try:
            y, sr = sf.read(temp_path, always_2d=False)
        except Exception as e:
            raise RuntimeError(f"Failed to load audio file (may be unsupported format): {e}") from e

        # stereo -> mono
        if y.ndim > 1:
            y = np.mean(y, axis=1)

        print(f"[INFO] Audio loaded: {len(y)} samples, SR: {sr}")

        # 더 촘촘한 분석을 위해 hop_length를 줄임 (256 → 약 0.006초 간격, 128 → 약 0.003초 간격)
        hop_length = 128  # 512에서 128로 줄여서 약 4배 더 촘촘하게 분석
        feats = extract_features(y, int(sr), hop_length=hop_length)
        print(f"[INFO] Feature extraction complete: {len(feats)} frames (hop_length: {hop_length}, interval: ~{hop_length/sr:.4f}s)")

        result = {
            "filename": file.filename,
            "sample_rate": int(sr),
            "hop_length": hop_length,
            "features": feats,
        }

        # 분석 결과를 JSON 로그로 저장
        try:
            logs_dir = Path("logs")
            logs_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            safe_name = (file.filename or "audio").replace(os.sep, "_")
            log_path = logs_dir / f"analyze-{timestamp}-{safe_name}.json"
            with log_path.open("w", encoding="utf-8") as f:
                json.dump(result, f, ensure_ascii=False, indent=2)
            print(f"[INFO] Analysis log saved: {log_path}")
        except Exception as log_err:
            print(f"[WARN] Error saving log (ignored): {log_err}")

        return JSONResponse(result)
    except Exception as e:
        print(f"[ERROR] Error occurred: {str(e)}")
        traceback.print_exc()
        return JSONResponse(
            status_code=500,
            content={"error": str(e)},
        )
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except Exception:
                pass


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)

