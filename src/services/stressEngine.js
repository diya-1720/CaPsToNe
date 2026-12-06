/**
 * AWEN Real Stress Detection & Pattern Engine (Client-Side Parity with backend/ml_engine.py)
 *
 * Uses personal resting corridor (μ ± σ Z-score), 3D IMU motion gating (|a| > 1.20g or < 0.80g),
 * LM35 thermal skin-contact validity (>= 32.0°C), and optional Observation Mode dampening.
 */

export const calculateStressIndicator = ({
  heartRate,
  temperature = null,
  accelMagnitude = 1.0,
  activity = 'Resting',
  isMoving = false,
  baseline = null,
  checkin = null,
  observationMode = false,
  contextOffsetBpm = 0,
  contextReason = ''
}) => {
  const hr = heartRate != null ? Number(heartRate) : null;
  if (hr === null || isNaN(hr) || hr <= 0) {
    return {
      status: 'STANDBY',
      score: null,
      explanation: 'No active heart rate reading available. Connect your ESP32 or record telemetry to evaluate stress pattern.',
      contributingSignals: [],
      isExertionFiltered: false,
      contextAdjustment: { offsetBpm: 0, reason: '', effectiveRestingHr: null },
      baselineComparison: null
    };
  }

  const rhr = baseline?.restingHr != null ? Number(baseline.restingHr) : 64.0;
  const rtemp = baseline?.restingTemp != null ? Number(baseline.restingTemp) : 36.6;
  const hrStdDev = Math.max(3.5, baseline?.hrStdDev != null ? Number(baseline.hrStdDev) : 4.8);

  // Derive Adaptive Context Corridor from recent check-in or explicit offset
  let ctxOffset = Math.max(0, Number(contextOffsetBpm || 0));
  let ctxReason = contextReason || '';
  if (ctxOffset === 0 && checkin) {
    const blob = `${checkin.mood || ''} ${checkin.activity_context || ''} ${checkin.notes || ''}`.toLowerCase();
    const reasons = [];
    if (/(poor sleep|sleep loss|insomnia|sleepless)/.test(blob)) reasons.push('Poor Sleep');
    if (/(caffeine|coffee|espresso|chai|energy drink)/.test(blob)) reasons.push('Caffeine');
    if (reasons.length >= 2) ctxOffset = 6.5;
    else if (reasons.length === 1) ctxOffset = 5.0;
    ctxReason = reasons.join(' + ');
  }
  const effectiveRhr = rhr + ctxOffset;

  const temp = (temperature != null && !isNaN(Number(temperature))) ? Number(temperature) : null;
  const accelMag = (accelMagnitude != null && !isNaN(Number(accelMagnitude))) ? Number(accelMagnitude) : 1.0;
  const hrDelta = hr - effectiveRhr;
  const zScore = hrDelta / hrStdDev;

  // 1. 3D IMU Motion & Physical Activity Gate
  const activeActivities = ['Walking', 'Climbing Stairs', 'Gym', 'Running', 'Active', 'Exercise'];
  const isActive = (accelMag > 1.20) || (accelMag < 0.80) || Boolean(isMoving) || activeActivities.includes(activity);
  const isExertionExplained = isActive && ((hr - rhr) > 0);

  const contributingSignals = [];
  if (ctxOffset > 0) {
    contributingSignals.push(`Adaptive Context Corridor (+${ctxOffset.toFixed(1)} BPM tolerance for ${ctxReason || 'Check-in'}) preventing false alerts`);
  }
  const baseScore = 16.0;
  let score = baseScore;
  let state = 'LOW';
  let explanation = 'Current readings sit comfortably inside your personal resting baseline.';

  if (isExertionExplained) {
    contributingSignals.push(`Heart rate elevation (${(hr - rhr) >= 0 ? '+' : ''}${(hr - rhr).toFixed(1)} BPM) explained by movement (${activity})`);
    contributingSignals.push(`3D IMU exertion gate active (${accelMag.toFixed(2)}g)`);
    score = Math.min(34.0, baseScore + Math.max(0, hr - rhr) * 0.10);
    state = 'LOW';
    explanation = 'Elevated heart rate aligns cleanly with physical movement rather than resting strain.';
  } else {
    // Continuous, strictly monotonic Z-score resting curve (zero boundary jumps)
    if (zScore <= 0.0) {
      contributingSignals.push(`Resting pulse within personal corridor (${effectiveRhr.toFixed(1)} ± ${hrStdDev.toFixed(1)} BPM)`);
      score += Math.max(-4.0, zScore * 2.5);
    } else if (zScore <= 1.2) {
      contributingSignals.push(`Resting pulse within personal corridor (${effectiveRhr.toFixed(1)} ± ${hrStdDev.toFixed(1)} BPM)`);
      score += zScore * 14.0;
    } else if (zScore <= 2.4) {
      contributingSignals.push(`Mild resting elevation (+${hrDelta.toFixed(1)} BPM, +${zScore.toFixed(1)}σ) with low motion`);
      score += 16.8 + (zScore - 1.2) * 20.0;
    } else if (zScore <= 4.0) {
      contributingSignals.push(`Elevated resting pulse (+${hrDelta.toFixed(1)} BPM, +${zScore.toFixed(1)}σ) while still`);
      score += 40.8 + (zScore - 2.4) * 18.0;
    } else {
      contributingSignals.push(`High resting outlier (+${hrDelta.toFixed(1)} BPM, +${zScore.toFixed(1)}σ) while still`);
      score += 69.6 + Math.min(14.0, (zScore - 4.0) * 6.0);
    }

    // Thermal gate: only count skin warmth when probe has real contact (>= 32.0°C)
    if (temp !== null) {
      if (temp >= 32.0 && temp <= 43.0) {
        const tempDelta = temp - rtemp;
        if (Math.abs(tempDelta) >= 0.5) {
          score += Math.min(15.0, Math.abs(tempDelta) * 8.0);
          contributingSignals.push(`Skin temperature shift (${tempDelta >= 0 ? '+' : ''}${tempDelta.toFixed(1)}°C vs baseline)`);
        }
      } else if (temp < 32.0) {
        contributingSignals.push(`Cool ambient LM35 reading (${temp.toFixed(1)}°C < 32°C) excluded from thermal strain`);
      }
    }

    // Recent check-in context (strictly secondary supporting signal)
    if (zScore > 0.75 && checkin) {
      const moodStr = (checkin.mood || checkin.label || '').toLowerCase();
      if (['difficult', 'poor', 'stressed', 'anxious', 'unwell'].includes(moodStr)) {
        score += 8.0;
        contributingSignals.push('Recent check-in notes elevated fatigue/strain');
      }
      if (checkin.notes) {
        const lowerNotes = checkin.notes.toLowerCase();
        if (['poor sleep', 'insomnia', 'tired', 'headache', 'overworked', 'stressed', 'fatigue'].some(w => lowerNotes.includes(w))) {
          score += 6.0;
          contributingSignals.push('Recent reflection mentions sleep loss or fatigue');
        }
      }
    }

    if (observationMode) {
      score = Math.min(score, 62.0);
      contributingSignals.push('Observation Mode active: dampened until 3–7 day baseline matures');
    }

    const finalCalculated = Math.min(100, Math.max(0, Math.round(score)));
    if (finalCalculated >= 70) {
      state = 'POSSIBLE STRESS';
      explanation = 'Multiple resting signals sit well above your learned baseline while movement is minimal.';
    } else if (finalCalculated >= 40) {
      state = 'ELEVATED';
      explanation = 'Resting heart rate is moderately above your normal pattern during low physical movement.';
    } else {
      state = 'LOW';
      explanation = 'Current readings sit comfortably inside your personal resting baseline.';
    }
  }

  const finalScore = Math.min(100, Math.max(0, Math.round(score)));

  return {
    status: state,
    score: finalScore,
    explanation,
    contributingSignals,
    isExertionFiltered: isExertionExplained,
    contextAdjustment: {
      offsetBpm: Number(ctxOffset.toFixed(1)),
      reason: ctxReason,
      effectiveRestingHr: Number(effectiveRhr.toFixed(1))
    },
    baselineComparison: {
      restingHr: Number(rhr.toFixed(1)),
      effectiveRestingHr: Number(effectiveRhr.toFixed(1)),
      currentHr: Number(hr.toFixed(1)),
      hrDelta: Number(hrDelta.toFixed(1)),
      zScore: Number(zScore.toFixed(2)),
      restingTemp: Number(rtemp.toFixed(1)),
      currentTemp: temp !== null ? Number(temp.toFixed(1)) : null,
      accelMagnitude: Number(accelMag.toFixed(2))
    }
  };
};
