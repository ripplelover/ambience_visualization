import React, { useEffect, useRef, useState } from "react";

type FeaturePoint = {
  time: number;
  rms: number;
  peak_freq: number;
  pitch?: number; // autocorrelation 기반 피치
  low_band: number;
  mid_band: number;
  high_band: number;
};

const LETTERS = "가나다라마바사아자차카타파하".split("");

type SubtitleVisual = {
  fontSize: number;
  translateY: number;
  color: string;
  fontWeight: number;
};

type SubtitleToken = {
  char: string;
  timestamp: number;
  audioTime: number; // 오디오 재생 시간 (초)
  offsetY: number; // 피치에 따른 수직 위치
  fontSize: number; // 생성 시점의 볼륨에 따른 고정 크기
  alpha: number; // 생성 시점의 투명도
  color: string; // 생성 시점의 피치에 따른 색상
  fontWeight: number; // 생성 시점의 볼륨에 따른 굵기
};

export const App: React.FC = () => {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [features, setFeatures] = useState<FeaturePoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [subtitleVisual, setSubtitleVisual] = useState<SubtitleVisual>({
    fontSize: 32,
    translateY: 0,
    color: "#E5E7EB",
    fontWeight: 600,
  });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const subtitleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const realtimeTokenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pitchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastTokenTimeRef = useRef<number>(0);
  const lastAudioTimeRef = useRef<number>(0);
  const subtitleTokensRef = useRef<SubtitleToken[]>([]);
  
  // 부드러운 전환을 위한 이전 상태 저장
  const prevStateRef = useRef<{
    opacity: number;
    size: number;
    pitchOffset: number;
    letterCount: number;
    avgRms: number;
    avgPitch: number;
  }>({
    opacity: 0,
    size: 120,
    pitchOffset: 0,
    letterCount: 0,
    avgRms: 0,
    avgPitch: 0,
  });
  const subtitleVisualRef = useRef<SubtitleVisual>({
    fontSize: 32,
    translateY: 0,
    color: "#E5E7EB",
    fontWeight: 600,
  });

  // 부드러운 전환을 위한 선형 보간 함수
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  useEffect(() => {
    const subtitleCanvas = subtitleCanvasRef.current;
    const realtimeTokenCanvas = realtimeTokenCanvasRef.current;
    const pitchCanvas = pitchCanvasRef.current;
    const audio = audioRef.current;
    if (!subtitleCanvas || !realtimeTokenCanvas || !pitchCanvas || !audio) return;
    
    const subtitleCtx = subtitleCanvas.getContext("2d");
    const realtimeTokenCtx = realtimeTokenCanvas.getContext("2d");
    const pitchCtx = pitchCanvas.getContext("2d");
    if (!subtitleCtx || !realtimeTokenCtx || !pitchCtx) return;

    const render = () => {
      if (!audio || !subtitleCtx || !pitchCtx) return;
      const currentTime = audio.currentTime;
      const prevAudioTime = lastAudioTimeRef.current;
      
      // 오디오 시간이 뒤로 이동했는지 감지 (되감기, 스크러버 이동)
      if (currentTime < prevAudioTime - 0.5) {
        // 시간이 0.5초 이상 뒤로 이동했으면 토큰 생성 시간 재설정
        lastTokenTimeRef.current = currentTime;
        // 현재 시간보다 미래의 토큰들은 제거
        subtitleTokensRef.current = subtitleTokensRef.current.filter(
          (t) => t.audioTime <= currentTime
        );
      }
      
      lastAudioTimeRef.current = currentTime;

      // 캔버스 초기화
      subtitleCtx.clearRect(0, 0, subtitleCanvas.width, subtitleCanvas.height);
      subtitleCtx.fillStyle = "#020617";
      subtitleCtx.fillRect(0, 0, subtitleCanvas.width, subtitleCanvas.height);

      realtimeTokenCtx.clearRect(0, 0, realtimeTokenCanvas.width, realtimeTokenCanvas.height);
      realtimeTokenCtx.fillStyle = "#020617";
      realtimeTokenCtx.fillRect(0, 0, realtimeTokenCanvas.width, realtimeTokenCanvas.height);

      pitchCtx.clearRect(0, 0, pitchCanvas.width, pitchCanvas.height);
      pitchCtx.fillStyle = "#020617";
      pitchCtx.fillRect(0, 0, pitchCanvas.width, pitchCanvas.height);

      if (features.length === 0) {
        subtitleCtx.fillStyle = "#9CA3AF";
        subtitleCtx.font = "16px system-ui";
        subtitleCtx.fillText("오디오를 업로드하면 시각화가 시작됩니다.", 40, subtitleCanvas.height / 2);
        
        realtimeTokenCtx.fillStyle = "#9CA3AF";
        realtimeTokenCtx.font = "16px system-ui";
        realtimeTokenCtx.fillText("오디오를 업로드하면 시각화가 시작됩니다.", 40, realtimeTokenCanvas.height / 2);
        
        animationRef.current = requestAnimationFrame(render);
        return;
      }

      // RMS threshold: 동적으로 조정 (더 민감하게 감지)
      // 최소값을 찾아서 그보다 약간 높게 설정
      const allRms = features.map(f => f.rms).filter(r => r > 0);
      const minRms = allRms.length > 0 ? Math.min(...allRms) : 0;
      const maxRms = allRms.length > 0 ? Math.max(...allRms) : 0.001;
      // threshold를 매우 낮게 설정하여 작은 소리도 감지
      const RMS_THRESHOLD = Math.max(minRms * 0.3, maxRms * 0.01, 0.000001);
      
      const timeWindow = 0.15; // 더 짧은 윈도로 반응성을 높임
      const activeFeatures = features.filter(
        (f) => Math.abs(f.time - currentTime) <= timeWindow && f.rms >= RMS_THRESHOLD
      );
      
      // 디버깅: activeFeatures가 비어있으면 최소한 가까운 프레임이라도 사용
      let finalFeatures = activeFeatures;
      if (finalFeatures.length === 0 && features.length > 0) {
        // 가장 가까운 프레임 찾기
        const closestIdx = findClosestFeatureIndex(features, currentTime);
        const closestFeature = features[closestIdx];
        if (closestFeature && Math.abs(closestFeature.time - currentTime) <= 0.5) {
          finalFeatures = [closestFeature];
        }
      }

      // 현재 상태 계산
      let targetOpacity = 0;
      let targetSize = 120;
      let targetPitchOffset = 0;
      let targetLetterCount = 0;
      let targetAvgRms = 0;
      let targetAvgPitch = 0;

      if (finalFeatures.length > 0) {
        const avgRms = finalFeatures.reduce((sum, f) => sum + f.rms, 0) / finalFeatures.length;
        const maxRms = finalFeatures.reduce((m, f) => (f.rms > m ? f.rms : m), 0);
        
        // 대역별 에너지 계산 (저음/중음/고음)
        const avgLowBand = finalFeatures.reduce((sum, f) => sum + f.low_band, 0) / finalFeatures.length;
        const avgMidBand = finalFeatures.reduce((sum, f) => sum + f.mid_band, 0) / finalFeatures.length;
        const avgHighBand = finalFeatures.reduce((sum, f) => sum + f.high_band, 0) / finalFeatures.length;
        
        const pitches = finalFeatures.map(f => f.pitch !== undefined && f.pitch > 0 ? f.pitch : f.peak_freq);
        const validPitches = pitches.filter(p => p > 0);
        const avgPitch = validPitches.length > 0
          ? validPitches.reduce((sum, p) => sum + p, 0) / validPitches.length
          : 0;

        const soundDuration = finalFeatures.length > 1 
          ? finalFeatures[finalFeatures.length - 1].time - finalFeatures[0].time + 0.1
          : 0.2;
        const durationLetters = soundDuration * 2.5; // 초당 약 2.5글자
        const energyLetters = maxRms * 100; // 더 민감하게 반응
        const letterCount = Math.min(Math.max(1, Math.floor(durationLetters + energyLetters)), LETTERS.length);

        // RMS 정규화: 전체 RMS 범위를 고려하여 동적으로 조정
        const allRmsValues = features.map(f => f.rms).filter(r => r > 0);
        const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
        const normalizedRms = clamp(avgRms / maxRmsOverall, 0, 1);
        
        // 소리 크기에 따른 글자 크기 (더 넓은 범위)
        const volumeFactor = clamp(0.7 + normalizedRms * 2.0, 0.7, 2.7);
        const size = 100 * volumeFactor; // 기본 크기 조정

        // 피치 계산
        const minFreq = 80;
        const maxFreq = 2000;
        const clampedPitch = clamp(avgPitch, minFreq, maxFreq);
        const normPitch = (clampedPitch - minFreq) / (maxFreq - minFreq);
        const pitchOffset = (normPitch - 0.5) * 200; // 수직 위치

        // 투명도: 소리 크기에 따라 (큰 소리 = 더 불투명)
        // 최소 opacity를 높여서 작은 소리도 보이도록
        const opacity = clamp(0.4 + normalizedRms * 0.6, 0.4, 1.0);

        targetOpacity = opacity;
        targetSize = size;
        targetPitchOffset = pitchOffset;
        targetLetterCount = letterCount;
        targetAvgRms = avgRms;
        targetAvgPitch = avgPitch;
      } else if (features.length > 0) {
        // finalFeatures가 비어있어도 features가 있으면 기본값 사용
        const allRmsValues = features.map(f => f.rms).filter(r => r > 0);
        const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
        targetAvgRms = maxRmsOverall * 0.1; // 최소값
        targetAvgPitch = (80 + 2000) / 2; // 중간값
      }

      // 부드러운 전환 (lerp)
      const smoothFactor = 0.3; // 값을 키워 반응 속도를 높임 (너무 느리게 끌려오지 않도록)
      const prev = prevStateRef.current;
      
      const currentOpacity = lerp(prev.opacity, targetOpacity, smoothFactor);
      const currentSize = lerp(prev.size, targetSize, smoothFactor);
      const currentPitchOffset = lerp(prev.pitchOffset, targetPitchOffset, smoothFactor);
      const currentLetterCount = Math.round(lerp(prev.letterCount, targetLetterCount, smoothFactor));
      const currentAvgRms = lerp(prev.avgRms, targetAvgRms, smoothFactor);
      const currentAvgPitch = lerp(prev.avgPitch, targetAvgPitch, smoothFactor);

      // 상태 업데이트
      prevStateRef.current = {
        opacity: currentOpacity,
        size: currentSize,
        pitchOffset: currentPitchOffset,
        letterCount: currentLetterCount,
        avgRms: currentAvgRms,
        avgPitch: currentAvgPitch,
      };

      // ========== 왼쪽 뷰: 자막 표시 ==========
      // 오디오가 끝났거나 정지된 경우 자막 즉시 정리
      if (audio.ended || (audio.paused && currentTime >= audio.duration - 0.05)) {
        subtitleTokensRef.current = [];
        lastTokenTimeRef.current = 0;
      }

      // 자막 토큰 생성 - 피치/음량 공과 완전히 동일한 데이터 사용
      // finalFeatures가 있으면 무조건 토큰 생성
      if (
        !audio.paused &&
        !audio.ended &&
        finalFeatures.length > 0
      ) {
        // 오디오 시간 기준으로 토큰 생성 간격 체크
        // 일반 자막 속도에 맞춤 (피로감 없이 자연스러운 속도)
        const minIntervalSec = 0.18; // 180ms = 0.18초 (일반 자막 속도)
        
        // 시간이 뒤로 이동했으면 토큰 생성 시간 재설정
        if (lastTokenTimeRef.current > 0 && currentTime < lastTokenTimeRef.current - 0.1) {
          lastTokenTimeRef.current = Math.max(0, currentTime - minIntervalSec);
        }
        
        const timeSinceLastToken = lastTokenTimeRef.current === 0 ? Infinity : currentTime - lastTokenTimeRef.current;
        
        // 첫 토큰이거나 간격이 충분하면 무조건 생성
        if (lastTokenTimeRef.current === 0 || timeSinceLastToken >= minIntervalSec) {
          const minFreq = 80;
          const maxFreq = 2000;
          
          // finalFeatures에서 직접 피치와 RMS 계산 (피치/음량 공과 동일)
          const avgRms = finalFeatures.reduce((sum, f) => sum + f.rms, 0) / finalFeatures.length;
          const pitches = finalFeatures.map(f => f.pitch !== undefined && f.pitch > 0 ? f.pitch : f.peak_freq);
          const validPitches = pitches.filter(p => p > 0);
          const avgPitch = validPitches.length > 0
            ? validPitches.reduce((sum, p) => sum + p, 0) / validPitches.length
            : (minFreq + maxFreq) / 2;
          
          // 피치 계산
          const effectivePitch = avgPitch > 0 ? avgPitch : (minFreq + maxFreq) / 2;
          const clampedPitch = clamp(effectivePitch, minFreq, maxFreq);
          const pitchRatio = (clampedPitch - minFreq) / (maxFreq - minFreq);
          const index = Math.min(
            LETTERS.length - 1,
            Math.max(0, Math.floor(pitchRatio * LETTERS.length))
          );
          const token = LETTERS[index];
          
          // 오디오 시간 기준으로 오래된 토큰 제거
          const VISIBLE_WINDOW_SEC = 2.5; // 렌더링과 동일하게 2.5초
          const trimmed = subtitleTokensRef.current.filter(
            (t) => {
              const timeDiff = currentTime - t.audioTime;
              return timeDiff >= -0.1 && timeDiff <= VISIBLE_WINDOW_SEC;
            }
          );
          
          // RMS 정규화 (피치/음량 공과 동일한 방식)
          const allRmsValues = features.map((f) => f.rms).filter((r) => r > 0);
          const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
          const normalizedRms = clamp(avgRms / maxRmsOverall, 0.15, 1);
          
          // 피치에 따른 위/아래 위치
          const offsetY = (pitchRatio - 0.5) * 120;
          
          // 볼륨에 따른 크기
          const baseFontSize = 55;
          const fontSize = baseFontSize + normalizedRms * 95;
          
          // 투명도
          const alpha = 0.8 + normalizedRms * 0.2;
          
          // 피치에 따른 색상 (공과 동일)
          let hue, saturation, lightness;
          if (pitchRatio < 0.25) {
            hue = 220;
            saturation = 70;
            lightness = 70 + normalizedRms * 25;
          } else if (pitchRatio < 0.75) {
            hue = 0;
            saturation = 0;
            lightness = 75 + normalizedRms * 20;
          } else {
            hue = 15;
            saturation = 80;
            lightness = 70 + normalizedRms * 25;
          }
          const color = `hsl(${hue}, ${saturation}%, ${lightness}%)`;

          // 음량에 따른 굵기 (200~950)
          const fontWeight = 200 + normalizedRms * 750;

          subtitleTokensRef.current = [...trimmed, { 
            char: token, 
            timestamp: Date.now(),
            audioTime: currentTime,
            offsetY, 
            fontSize,
            alpha,
            color,
            fontWeight
          }];
          
          lastTokenTimeRef.current = currentTime;
        }
      }

      // 자막 렌더링
      // 일반 자막처럼 자연스럽게 표시 (피로감 없이)
      const VISIBLE_WINDOW_SEC = 2.5; // 2.5초간 표시 (일반 자막 속도)
      const visibleTokens = subtitleTokensRef.current.filter(
        (t) => {
          const timeDiff = currentTime - t.audioTime;
          // 현재 시간 이후의 토큰도 표시 (동기화 오차 보정)
          return timeDiff >= -0.1 && timeDiff <= VISIBLE_WINDOW_SEC;
        }
      );

      if (visibleTokens.length > 0) {
        // 시간 순서대로 정렬
        const sortedTokens = [...visibleTokens].sort((a, b) => a.audioTime - b.audioTime);
        
        const centerX = subtitleCanvas.width / 2;
        const centerY = subtitleCanvas.height / 2;

        // 글자 간 고정 간격
        const avgSize = sortedTokens.reduce((sum, t) => sum + t.fontSize, 0) / sortedTokens.length;
        const letterSpacing = Math.max(avgSize * 0.85, 60);
        const totalWidth = (sortedTokens.length - 1) * letterSpacing;
        const startX = centerX - totalWidth / 2;

        // 각 토큰 렌더링
        sortedTokens.forEach((token, idx) => {
          subtitleCtx.save();

          subtitleCtx.globalAlpha = token.alpha;
          // 음량에 따른 굵기 적용 (200~950 범위)
          subtitleCtx.font = `${Math.round(token.fontWeight)} ${Math.round(token.fontSize)}px system-ui, -apple-system, BlinkMacSystemFont, "Pretendard", "Noto Sans KR", sans-serif`;
          subtitleCtx.textAlign = "center";
          subtitleCtx.textBaseline = "middle";

          const x = startX + idx * letterSpacing;
          const y = centerY + token.offsetY;

          // 그림자
          subtitleCtx.shadowColor = "rgba(0, 0, 0, 0.9)";
          subtitleCtx.shadowBlur = token.fontSize * 0.1;
          subtitleCtx.shadowOffsetX = token.fontSize * 0.04;
          subtitleCtx.shadowOffsetY = token.fontSize * 0.04;

          // 테두리
          subtitleCtx.strokeStyle = "rgba(15,23,42,0.98)";
          subtitleCtx.lineWidth = Math.max(3, token.fontSize * 0.08);
          subtitleCtx.strokeText(token.char, x, y);

          // 메인 텍스트
          subtitleCtx.fillStyle = token.color;
          subtitleCtx.fillText(token.char, x, y);

          subtitleCtx.restore();
        });

        // 그림자 리셋
        subtitleCtx.shadowBlur = 0;
        subtitleCtx.shadowOffsetX = 0;
        subtitleCtx.shadowOffsetY = 0;
      }

      // ========== 실시간 단일 토큰 표시 ==========
      // 소리에 맞춰서 하나의 토큰만 실시간으로 표시 (피치에 따라 위아래, 음량에 따라 굵기/크기)
      if (finalFeatures.length > 0 && !audio.paused && !audio.ended) {
        const minFreq = 80;
        const maxFreq = 2000;
        
        // finalFeatures에서 직접 피치와 RMS 계산
        const avgRms = finalFeatures.reduce((sum, f) => sum + f.rms, 0) / finalFeatures.length;
        const pitches = finalFeatures.map(f => f.pitch !== undefined && f.pitch > 0 ? f.pitch : f.peak_freq);
        const validPitches = pitches.filter(p => p > 0);
        const avgPitch = validPitches.length > 0
          ? validPitches.reduce((sum, p) => sum + p, 0) / validPitches.length
          : (minFreq + maxFreq) / 2;
        
        // 피치 계산
        const effectivePitch = avgPitch > 0 ? avgPitch : (minFreq + maxFreq) / 2;
        const clampedPitch = clamp(effectivePitch, minFreq, maxFreq);
        const pitchRatio = (clampedPitch - minFreq) / (maxFreq - minFreq);
        const index = Math.min(
          LETTERS.length - 1,
          Math.max(0, Math.floor(pitchRatio * LETTERS.length))
        );
        const token = LETTERS[index];
        
        // RMS 정규화
        const allRmsValues = features.map((f) => f.rms).filter((r) => r > 0);
        const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
        const normalizedRms = clamp(avgRms / maxRmsOverall, 0.15, 1);
        
        // 피치에 따른 위/아래 위치 (중앙 기준)
        const centerY = realtimeTokenCanvas.height / 2;
        const offsetY = (pitchRatio - 0.5) * (realtimeTokenCanvas.height - 100); // 더 넓은 범위
        
        // 볼륨에 따른 크기
        const baseFontSize = 80;
        const fontSize = baseFontSize + normalizedRms * 100; // 80~180px
        
        // 투명도
        const alpha = 0.9 + normalizedRms * 0.1;
        
        // 피치에 따른 색상 (공과 동일)
        let hue, saturation, lightness;
        if (pitchRatio < 0.25) {
          hue = 220;
          saturation = 70;
          lightness = 70 + normalizedRms * 25;
        } else if (pitchRatio < 0.75) {
          hue = 0;
          saturation = 0;
          lightness = 75 + normalizedRms * 20;
        } else {
          hue = 15;
          saturation = 80;
          lightness = 70 + normalizedRms * 25;
        }
        const color = `hsl(${hue}, ${saturation}%, ${lightness}%)`;

        // 음량에 따른 굵기 (200~950)
        const fontWeight = 200 + normalizedRms * 750;

        // 실시간 토큰 렌더링
        realtimeTokenCtx.save();
        
        realtimeTokenCtx.globalAlpha = alpha;
        realtimeTokenCtx.font = `${Math.round(fontWeight)} ${Math.round(fontSize)}px system-ui, -apple-system, BlinkMacSystemFont, "Pretendard", "Noto Sans KR", sans-serif`;
        realtimeTokenCtx.textAlign = "center";
        realtimeTokenCtx.textBaseline = "middle";

        const x = realtimeTokenCanvas.width / 2;
        const y = centerY + offsetY;

        // 그림자
        realtimeTokenCtx.shadowColor = "rgba(0, 0, 0, 0.9)";
        realtimeTokenCtx.shadowBlur = fontSize * 0.15;
        realtimeTokenCtx.shadowOffsetX = fontSize * 0.05;
        realtimeTokenCtx.shadowOffsetY = fontSize * 0.05;

        // 테두리
        realtimeTokenCtx.strokeStyle = "rgba(15,23,42,0.98)";
        realtimeTokenCtx.lineWidth = Math.max(4, fontSize * 0.1);
        realtimeTokenCtx.strokeText(token, x, y);

        // 메인 텍스트
        realtimeTokenCtx.fillStyle = color;
        realtimeTokenCtx.fillText(token, x, y);

        realtimeTokenCtx.restore();

        // 그림자 리셋
        realtimeTokenCtx.shadowBlur = 0;
        realtimeTokenCtx.shadowOffsetX = 0;
        realtimeTokenCtx.shadowOffsetY = 0;
      }

      // ========== 오른쪽 뷰: 피치/음량 시각화 (청각 장애인 접근성 강화) ==========
      const referenceY = pitchCanvas.height / 2;
      
      // 기준선 (더 명확하게)
      pitchCtx.strokeStyle = "rgba(148, 163, 184, 0.5)";
      pitchCtx.lineWidth = 2;
      pitchCtx.beginPath();
      pitchCtx.moveTo(20, referenceY);
      pitchCtx.lineTo(pitchCanvas.width - 20, referenceY);
      pitchCtx.stroke();

      // 피치 위치 인디케이터 (색상 온도로 표현)
      if (currentAvgPitch > 0) {
        const minFreq = 80;
        const maxFreq = 2000;
        const clampedPitch = clamp(currentAvgPitch, minFreq, maxFreq);
        const normPitch = (clampedPitch - minFreq) / (maxFreq - minFreq);
        const pitchY = referenceY - (normPitch - 0.5) * (pitchCanvas.height - 100);

        // 피치에 따른 색상
        let indicatorColor;
        if (normPitch < 0.25) {
          indicatorColor = "#60a5fa"; // 파란색 (낮은 음)
        } else if (normPitch < 0.75) {
          indicatorColor = "#e5e7eb"; // 흰색 (중간 음)
        } else {
          indicatorColor = "#f97316"; // 주황색 (높은 음)
        }

        // 소리 크기에 따른 크기 변화
        const allRmsValues = features.map(f => f.rms).filter(r => r > 0);
        const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
        const normalizedRms = clamp(currentAvgRms / maxRmsOverall, 0, 1);
        const indicatorSize = 10 + normalizedRms * 15;

        pitchCtx.fillStyle = indicatorColor;
        pitchCtx.beginPath();
        pitchCtx.arc(pitchCanvas.width / 2, pitchY, indicatorSize, 0, Math.PI * 2);
        pitchCtx.fill();

        // 맥동 효과 (큰 소리일수록)
        if (normalizedRms > 0.5) {
          const pulseSize = indicatorSize + Math.sin(Date.now() / 100) * normalizedRms * 5;
          pitchCtx.strokeStyle = indicatorColor;
          pitchCtx.lineWidth = 2;
          pitchCtx.globalAlpha = 0.3;
          pitchCtx.beginPath();
          pitchCtx.arc(pitchCanvas.width / 2, pitchY, pulseSize, 0, Math.PI * 2);
          pitchCtx.stroke();
          pitchCtx.globalAlpha = 1.0;
        }
      }

      // 피치 값 텍스트 (더 크고 명확하게)
      pitchCtx.font = "bold 22px system-ui";
      pitchCtx.fillStyle = "#e5e7eb";
      pitchCtx.textAlign = "left";
      pitchCtx.fillText(`Pitch: ${currentAvgPitch.toFixed(0)} Hz`, 20, 35);
      
      // RMS 값 텍스트 (소리 크기 시각화)
      pitchCtx.font = "bold 20px system-ui";
      const allRmsValues = features.map(f => f.rms).filter(r => r > 0);
      const maxRmsOverall = allRmsValues.length > 0 ? Math.max(...allRmsValues) : 0.001;
      const normalizedRms = clamp(currentAvgRms / maxRmsOverall, 0, 1);
      const volumeColor = normalizedRms > 0.7 ? "#fbbf24" : normalizedRms > 0.4 ? "#e5e7eb" : "#9ca3af";
      pitchCtx.fillStyle = volumeColor;
      pitchCtx.fillText(`Volume: ${(normalizedRms * 100).toFixed(1)}%`, 20, 65);

      // 피치 범위 표시 (더 명확하게)
      pitchCtx.font = "14px system-ui";
      pitchCtx.fillStyle = "rgba(148, 163, 184, 0.8)";
      pitchCtx.textAlign = "right";
      pitchCtx.fillText("2000 Hz (높은 음)", pitchCanvas.width - 20, 35);
      pitchCtx.fillText("80 Hz (낮은 음)", pitchCanvas.width - 20, pitchCanvas.height - 20);

      animationRef.current = requestAnimationFrame(render);
    };

    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
    }
    animationRef.current = requestAnimationFrame(render);

    return () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [features]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
    }
    const url = URL.createObjectURL(file);
    setAudioUrl(url);

    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("http://localhost:8000/analyze", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        throw new Error(`분석 실패: ${res.status}`);
      }

      const json = await res.json();
      setFeatures(json.features ?? []);
    } catch (err) {
      console.error(err);
      alert("오디오 분석 중 오류가 발생했습니다. 백엔드 서버가 켜져 있는지 확인해주세요.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(to bottom right, #020617, #111827)",
        color: "#E5E7EB",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "32px",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 960,
          borderRadius: 24,
          padding: 24,
          background:
            "radial-gradient(circle at top left, rgba(56,189,248,0.15), transparent 60%), #020617",
          boxShadow: "0 20px 45px rgba(0,0,0,0.6)",
          border: "1px solid rgba(148,163,184,0.25)",
        }}
      >
        <h1
          style={{
            fontSize: 28,
            marginBottom: 8,
            fontWeight: 600,
            letterSpacing: -0.02,
          }}
        >
          Ambience Visualization
        </h1>
        <p style={{ marginBottom: 24, color: "#9CA3AF", fontSize: 14 }}>
          환경음의 음량, 피치, 주파수 대역을 분석하여 &quot;가나다라마바사&quot; 자막으로 시각화합니다. 
          청각 장애인도 소리의 크기와 높낮이를 색상과 크기로 직관적으로 파악할 수 있습니다.
        </p>

        <div
          style={{
            display: "flex",
            gap: 16,
            alignItems: "center",
            marginBottom: 16,
            flexWrap: "wrap",
          }}
        >
          <label
            style={{
              padding: "8px 14px",
              borderRadius: 999,
              border: "1px dashed rgba(148,163,184,0.7)",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            오디오 파일 선택
            <input
              type="file"
              accept="audio/*"
              onChange={handleFileChange}
              style={{ display: "none" }}
            />
          </label>
          {loading && (
            <span style={{ fontSize: 13, color: "#FBBF24" }}>
              분석 중입니다... (파일 길이에 따라 시간이 걸릴 수 있습니다)
            </span>
          )}
        </div>

        <audio
          ref={audioRef}
          controls
          style={{ width: "100%", marginBottom: 16 }}
          src={audioUrl ?? undefined}
          onPlay={() => {
            // 재생 시작 시 토큰 생성 초기화
            // 첫 토큰이 바로 생성되도록 0으로 설정하거나 현재 시간보다 작게 설정
            lastTokenTimeRef.current = 0;
          }}
          onPause={() => {
            // 일시정지 시 토큰 정리하지 않음 (재생 시 이어서 표시)
          }}
          onSeeking={() => {
            // 스크러버를 드래그하는 중 - 토큰 생성 일시 중단
            const audio = audioRef.current;
            if (audio) {
              // 현재 시간보다 미래의 토큰 제거
              subtitleTokensRef.current = subtitleTokensRef.current.filter(
                (t) => t.audioTime <= audio.currentTime
              );
            }
          }}
          onSeeked={() => {
            // 스크러버를 놓았을 때 - 토큰 생성 시간 재설정
            const audio = audioRef.current;
            if (audio) {
              // 바로 토큰이 생성되도록 간격을 고려하여 설정
              lastTokenTimeRef.current = Math.max(0, audio.currentTime - 0.12);
              // 현재 시간보다 미래의 토큰 제거
              subtitleTokensRef.current = subtitleTokensRef.current.filter(
                (t) => t.audioTime <= audio.currentTime
              );
            }
          }}
          onTimeUpdate={() => {
            // 시간 업데이트 시 되감기 감지
            const audio = audioRef.current;
            if (audio && lastAudioTimeRef.current) {
              const timeDiff = audio.currentTime - lastAudioTimeRef.current;
              // 시간이 0.5초 이상 뒤로 이동했으면 되감기로 간주
              if (timeDiff < -0.5) {
                // 바로 토큰이 생성되도록 간격을 고려하여 설정
                lastTokenTimeRef.current = Math.max(0, audio.currentTime - 0.12);
                subtitleTokensRef.current = subtitleTokensRef.current.filter(
                  (t) => t.audioTime <= audio.currentTime
                );
              }
            }
          }}
          onEnded={() => {
            // 재생 종료 시 토큰 정리
            subtitleTokensRef.current = [];
            lastTokenTimeRef.current = 0;
          }}
        />

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
            marginBottom: 16,
          }}
        >
          {/* 왼쪽: 자막 뷰 */}
          <div>
            <h3 style={{ fontSize: 14, color: "#9CA3AF", marginBottom: 8, fontWeight: 500 }}>
              자막
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 실시간 단일 토큰 */}
              <div>
                <h4 style={{ fontSize: 12, color: "#6B7280", marginBottom: 4, fontWeight: 500 }}>
                  실시간 토큰
                </h4>
                <canvas
                  ref={realtimeTokenCanvasRef}
                  width={580}
                  height={180}
                  style={{
                    width: "100%",
                    borderRadius: 12,
                    border: "1px solid rgba(31,41,55,1)",
                    backgroundColor: "#020617",
                  }}
                />
              </div>
              {/* 기존 자막 (가나다라마바사...) */}
              <div>
                <h4 style={{ fontSize: 12, color: "#6B7280", marginBottom: 4, fontWeight: 500 }}>
                  자막 흐름
                </h4>
                <canvas
                  ref={subtitleCanvasRef}
                  width={580}
                  height={200}
                  style={{
                    width: "100%",
                    borderRadius: 12,
                    border: "1px solid rgba(31,41,55,1)",
                    backgroundColor: "#020617",
                  }}
                />
              </div>
            </div>
          </div>

          {/* 오른쪽: 피치/음량 시각화 뷰 */}
          <div>
            <h3 style={{ fontSize: 14, color: "#9CA3AF", marginBottom: 8, fontWeight: 500 }}>
              피치 & 음량
            </h3>
            <canvas
              ref={pitchCanvasRef}
              width={580}
              height={400}
              style={{
                width: "100%",
                borderRadius: 16,
                border: "1px solid rgba(31,41,55,1)",
                backgroundColor: "#020617",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

function findClosestFeatureIndex(features: FeaturePoint[], time: number): number {
  if (features.length === 0) return 0;
  let lo = 0;
  let hi = features.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (features[mid].time < time) lo = mid + 1;
    else hi = mid - 1;
  }
  const idx1 = clampIndex(lo, features.length);
  const idx2 = clampIndex(lo - 1, features.length);
  const d1 = Math.abs(features[idx1].time - time);
  const d2 = Math.abs(features[idx2].time - time);
  return d1 < d2 ? idx1 : idx2;
}

function clampIndex(i: number, length: number): number {
  if (i < 0) return 0;
  if (i >= length) return length - 1;
  return i;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeBand(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const scaled = Math.log10(1 + Math.max(0, v));
  return clamp(scaled / 2, 0, 1);
}

