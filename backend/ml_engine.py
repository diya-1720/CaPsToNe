import math
from typing import Optional, Dict, Any, List
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler


class PersonalizedPhysiologicalEngine:
    """
    AWEN Core Intelligence Engine.
    Trains a personalized StandardScaler + IsolationForest anomaly detector per user
    on genuine resting readings and combines it with statistical Z-score (μ ± 2σ),
    3D IMU motion gating, and thermal probe validity filtering to eliminate false alarms.
    """

    def __init__(self):
        self.baseline = {
            "resting_hr": 64.0,
            "resting_spo2": 98.5,
            "resting_temp": 36.6,
            "hr_std_dev": 4.8,
            "recovery_rate_bpm_per_min": 18.0,
            "learning_progress_pct": 100,
            "days_observed": 5,
        }

        self.activity_multipliers = {
            "Resting": {"hr_offset": 0, "temp_offset": 0.0},
            "Studying": {"hr_offset": 5, "temp_offset": 0.1},
            "Working": {"hr_offset": 8, "temp_offset": 0.2},
            "Traveling": {"hr_offset": 10, "temp_offset": 0.2},
            "Walking": {"hr_offset": 22, "temp_offset": 0.4},
            "Climbing Stairs": {"hr_offset": 35, "temp_offset": 0.6},
            "Gym": {"hr_offset": 45, "temp_offset": 0.8},
            "Running": {"hr_offset": 55, "temp_offset": 1.0},
            "Feeling Unwell": {"hr_offset": 12, "temp_offset": 0.8},
        }

        # Per-user trained models: user_id -> {"model": IsolationForest, "scaler": StandardScaler, "samples": int}
        self._user_models: Dict[str, Dict[str, Any]] = {}

    @staticmethod
    def _is_resting_row(r: dict) -> bool:
        act = str(r.get("activity_state") or r.get("activity") or "Resting").strip()
        if act in {"Walking", "Climbing Stairs", "Gym", "Running", "Active", "Exercise"}:
            return False
        mag = r.get("accel_magnitude")
        if mag is not None:
            try:
                m = float(mag)
                if m > 1.20 or m < 0.80:
                    return False
            except (TypeError, ValueError):
                pass
        return True

    def compute_learned_baseline(self, rows: List[dict]) -> Optional[dict]:
        """
        Computes a robust personalized resting baseline using Tukey IQR outlier filtering
        over genuine resting hardware readings.
        """
        if not rows:
            return None

        resting_hrs: List[float] = []
        resting_spo2s: List[float] = []
        resting_temps: List[float] = []

        for r in rows:
            if not self._is_resting_row(r):
                continue
            hr = r.get("heart_rate") if r.get("heart_rate") is not None else r.get("bpm")
            if hr is not None:
                try:
                    hr_val = float(hr)
                    # Reject single-beat optical PPG dropout spikes (<45 or >165 BPM)
                    if 45.0 <= hr_val <= 165.0:
                        resting_hrs.append(hr_val)
                except (TypeError, ValueError):
                    pass

            sp = r.get("spo2")
            if sp is not None:
                try:
                    sp_val = float(sp)
                    if 80.0 <= sp_val <= 100.0:
                        resting_spo2s.append(sp_val)
                except (TypeError, ValueError):
                    pass

            tp = r.get("temperature")
            if tp is not None:
                try:
                    tp_val = float(tp)
                    # Exclude room-temperature / unattached LM35 probe (< 32°C)
                    if 32.0 <= tp_val <= 42.5:
                        resting_temps.append(tp_val)
                except (TypeError, ValueError):
                    pass

        if len(resting_hrs) < 5:
            return None

        arr_hr = np.array(resting_hrs, dtype=float)
        if len(arr_hr) >= 8:
            q1, q3 = np.percentile(arr_hr, [25, 75])
            iqr = q3 - q1
            filtered_hr = arr_hr[(arr_hr >= q1 - 1.5 * iqr) & (arr_hr <= q3 + 1.5 * iqr)]
            if len(filtered_hr) >= 4:
                arr_hr = filtered_hr

        rhr = round(float(np.mean(arr_hr)), 1)
        hr_sd = round(max(3.5, min(9.5, float(np.std(arr_hr)))), 1)

        rspo2 = 98.5
        if resting_spo2s:
            rspo2 = round(float(np.median(np.array(resting_spo2s, dtype=float))), 1)

        rtemp = 36.6
        if resting_temps:
            rtemp = round(float(np.median(np.array(resting_temps, dtype=float))), 1)

        n_samples = len(resting_hrs)
        if n_samples < 15:
            confidence = "Learning"
        elif n_samples < 50:
            confidence = "Early baseline"
        elif n_samples < 150:
            confidence = "Developing baseline"
        else:
            confidence = "Stable baseline"

        return {
            "resting_hr": rhr,
            "resting_spo2": rspo2,
            "resting_temp": rtemp,
            "hr_std_dev": hr_sd,
            "confidence": confidence,
            "samples": n_samples,
        }

    def fit_personal_model(self, user_id: str, rows: List[dict]) -> dict:
        """
        Trains a per-user IsolationForest on multivariate resting telemetry
        [heart_rate, valid_temp, accel_magnitude]. Requires >= 15 calm resting rows.
        """
        if not user_id or not rows:
            return {"trained": False, "reason": "No user telemetry available", "sample_count": 0}

        features = []
        for r in rows:
            if not self._is_resting_row(r):
                continue
            hr = r.get("heart_rate") if r.get("heart_rate") is not None else r.get("bpm")
            if hr is None:
                continue
            try:
                hr_val = float(hr)
                if not (35.0 <= hr_val <= 180.0):
                    continue
                tp = r.get("temperature")
                tp_val = float(tp) if (tp is not None and 32.0 <= float(tp) <= 42.5) else self.baseline["resting_temp"]
                mag = r.get("accel_magnitude")
                mag_val = float(mag) if mag is not None else 1.0
                features.append([hr_val, tp_val, mag_val])
            except (TypeError, ValueError):
                continue

        if len(features) < 15:
            return {
                "trained": False,
                "reason": f"Collecting resting data ({len(features)}/15 calm samples needed)",
                "sample_count": len(features),
            }

        X = np.array(features, dtype=float)
        scaler = StandardScaler()
        X_scaled = scaler.fit_transform(X)

        model = IsolationForest(
            n_estimators=100,
            contamination=0.08,
            random_state=42,
        )
        model.fit(X_scaled)

        self._user_models[user_id] = {
            "model": model,
            "scaler": scaler,
            "samples": len(features),
        }
        return {
            "trained": True,
            "method": "StandardScaler + IsolationForest",
            "sample_count": len(features),
        }

    def _score_with_isolation_forest(
        self,
        user_id: Optional[str],
        hr: float,
        temp: Optional[float],
        accel_mag: float,
        rtemp: float,
    ) -> dict:
        bundle = self._user_models.get(user_id) if user_id else None
        if not bundle:
            return {"trained": False, "anomaly_flag": False, "ml_intensity": 0.0, "sample_count": 0}

        valid_temp = float(temp) if (temp is not None and 32.0 <= float(temp) <= 43.0) else rtemp
        X = np.array([[float(hr), valid_temp, float(accel_mag)]], dtype=float)
        X_scaled = bundle["scaler"].transform(X)
        pred = int(bundle["model"].predict(X_scaled)[0])  # -1 anomaly, 1 normal
        df_score = float(bundle["model"].decision_function(X_scaled)[0])
        # Higher positive intensity when decision_function < 0 (outlier)
        ml_intensity = max(0.0, min(1.0, (0.05 - df_score) * 3.5)) if pred == -1 else max(0.0, min(0.35, -df_score * 1.5))

        return {
            "trained": True,
            "method": "StandardScaler + IsolationForest",
            "sample_count": bundle["samples"],
            "anomaly_flag": (pred == -1),
            "decision_score": round(df_score, 3),
            "ml_intensity": round(ml_intensity, 3),
        }

    def analyze_readings(
        self,
        hr: float,
        spo2: Optional[float],
        temp: Optional[float],
        activity: str = "Resting",
        mood: str = "Normal",
        user_baseline: Optional[dict] = None,
        accel_magnitude: Optional[float] = 1.0,
        is_moving: bool = False,
        user_id: Optional[str] = None,
        observation_mode: bool = False,
        context_offset_bpm: float = 0.0,
        context_reason: str = "",
    ) -> dict:
        """
        Analyze live telemetry relative to personal baseline, 3D IMU motion context,
        and per-user IsolationForest anomaly status.
        """
        user_b = user_baseline or {}
        rhr = float(user_b.get("resting_hr") or user_b.get("restingHr") or self.baseline["resting_hr"])
        rspo2 = float(user_b.get("resting_spo2") or user_b.get("restingSpo2") or self.baseline["resting_spo2"])
        rtemp = float(user_b.get("resting_temp") or user_b.get("restingTemp") or self.baseline["resting_temp"])
        hr_sd = max(3.5, float(user_b.get("hr_std_dev") or user_b.get("hrStdDev") or user_b.get("hr_variance") or self.baseline["hr_std_dev"]))
        confidence_tier = str(user_b.get("confidence") or "Learning")
        is_personalized = (user_b.get("resting_hr") is not None or user_b.get("restingHr") is not None)

        accel_mag = float(accel_magnitude) if accel_magnitude is not None else 1.0
        active_activities = {"Walking", "Climbing Stairs", "Gym", "Running", "Active", "Exercise"}
        motion_detected = (accel_mag > 1.20) or (accel_mag < 0.80) or bool(is_moving) or (activity in active_activities)

        act_config = self.activity_multipliers.get(activity, {"hr_offset": 0, "temp_offset": 0.0})
        if motion_detected and act_config["hr_offset"] == 0:
            act_config = {"hr_offset": 22, "temp_offset": 0.4}

        expected_hr = rhr + act_config["hr_offset"] + (context_offset_bpm if act_config["hr_offset"] == 0 else 0.0)
        hr_delta = float(hr) - expected_hr
        raw_resting_delta = float(hr) - rhr

        valid_spo2 = float(spo2) if (spo2 is not None and 50.0 <= float(spo2) <= 100.0) else rspo2
        spo2_delta = rspo2 - valid_spo2

        has_valid_skin_temp = (temp is not None and 32.0 <= float(temp) <= 43.0)
        temp_delta = (float(temp) - (rtemp + act_config["temp_offset"])) if has_valid_skin_temp else 0.0

        z_hr = hr_delta / hr_sd
        raw_anomaly = (max(0.0, z_hr) * 0.85) + (max(0.0, spo2_delta) * 1.2) + (abs(temp_delta) * 0.9 if has_valid_skin_temp else 0.0)

        if raw_anomaly < 1.3:
            status = "Balanced" if raw_anomaly > 0.5 else "Excellent"
            confidence = min(98, math.floor(92 + (1.3 - raw_anomaly) * 4))
            stress_level = "low"
        elif raw_anomaly < 2.6:
            status = "Good"
            confidence = min(95, math.floor(87 + (2.6 - raw_anomaly) * 4))
            stress_level = "moderate"
        else:
            status = "Needs Attention"
            confidence = min(94, math.floor(84 + min(10.0, raw_anomaly)))
            stress_level = "elevated"

        is_activity_explained = motion_detected and (hr_delta <= 18.0)
        if is_activity_explained:
            status = "Balanced"
            stress_level = "low"
            reasoning = (
                f"Heart rate ({round(hr, 1)} BPM, {raw_resting_delta:+.1f} vs resting) matches physical movement "
                f"({activity}, IMU {round(accel_mag, 2)}g). Exertion filter prevented false alarm."
            )
        elif status == "Needs Attention":
            reasoning = (
                f"Resting heart rate is +{round(hr_delta, 1)} BPM ({round(z_hr, 1)}σ) above your expected pattern "
                f"for '{activity}' while movement is minimal ({round(accel_mag, 2)}g)."
            )
        elif status == "Good":
            reasoning = f"Mild variance ({hr_delta:+.1f} BPM from expected {round(expected_hr, 1)} BPM). Body pattern adapting normally."
        else:
            reasoning = f"Signals closely align with your personal quiet corridor ({round(rhr, 1)} ± {round(hr_sd, 1)} BPM)."

        stress_indicator = self.calculate_stress_indicator(
            hr=hr,
            temp=temp,
            accel_magnitude=accel_mag,
            activity=activity,
            is_moving=motion_detected,
            user_baseline=user_b,
            checkin_mood=mood,
            user_id=user_id,
            observation_mode=observation_mode,
            context_offset_bpm=context_offset_bpm,
            context_reason=context_reason,
        )

        return {
            "wellness_index": status,
            "confidence_score": confidence,
            "stress_level": stress_level,
            "readings": {
                "heart_rate": round(float(hr), 1),
                "spo2": round(valid_spo2, 1),
                "temperature": round(float(temp), 1) if temp is not None else None,
                "activity": activity,
                "mood": mood,
            },
            "baseline_comparison": {
                "resting_hr": round(rhr, 1),
                "expected_hr_for_activity": round(expected_hr, 1),
                "hr_delta": round(hr_delta, 1),
                "raw_resting_delta": round(raw_resting_delta, 1),
                "z_score": round(z_hr, 2),
                "is_activity_explained": is_activity_explained,
                "is_personalized": is_personalized,
                "confidence_tier": confidence_tier,
            },
            "explainability": {
                "summary": reasoning,
                "factors": [
                    {
                        "key": "baseline_delta",
                        "title": "Your Body Pattern Offset",
                        "label": "Your Body Pattern Offset",
                        "value": f"{hr_delta:+.1f} BPM ({z_hr:+.1f}σ)",
                        "status": "normal" if abs(z_hr) < 1.65 else "elevated",
                        "explanation": f"Current pulse ({round(hr, 1)} BPM) vs personal corridor ({round(rhr, 1)} ± {round(hr_sd, 1)} BPM).",
                    },
                    {
                        "key": "activity_context",
                        "title": "3D IMU Motion Gate",
                        "label": "3D IMU Motion Gate",
                        "value": f"{activity} · {round(accel_mag, 2)}g",
                        "status": "active" if is_activity_explained else "normal",
                        "explanation": (
                            f"Physical movement ({round(accel_mag, 2)}g) explains pulse elevation."
                            if is_activity_explained
                            else "Low movement state detected; resting comparison applied."
                        ),
                    },
                    {
                        "key": "spo2_stability",
                        "title": "Oxygen Stability",
                        "label": "Oxygen Stability",
                        "value": f"{round(valid_spo2, 1)}% ({'Optimal' if valid_spo2 >= 95 else 'Mild Variance'})",
                        "status": "normal" if valid_spo2 >= 95 else "warning",
                        "explanation": f"SpO₂ stability relative to your {'personalized' if is_personalized else 'starting'} baseline.",
                    },
                    {
                        "key": "model_confidence",
                        "title": "ML & Baseline Confidence",
                        "label": "ML & Baseline Confidence",
                        "value": f"{confidence}% · {confidence_tier}",
                        "status": "high",
                        "explanation": (
                            f"Evaluated using per-user IsolationForest ({stress_indicator.get('ml_model', {}).get('sample_count', 0)} samples) & μ ± 2σ."
                            if stress_indicator.get("ml_model", {}).get("trained")
                            else f"Personal statistical Z-score model ({confidence_tier})."
                        ),
                    },
                ],
            },
            "stress_indicator": stress_indicator,
        }

    def calculate_stress_indicator(
        self,
        hr: Optional[float],
        temp: Optional[float] = None,
        accel_magnitude: Optional[float] = 1.0,
        activity: str = "Resting",
        is_moving: bool = False,
        user_baseline: Optional[dict] = None,
        checkin_mood: Optional[str] = None,
        checkin_notes: Optional[str] = None,
        user_id: Optional[str] = None,
        observation_mode: bool = False,
        context_offset_bpm: float = 0.0,
        context_reason: str = "",
    ) -> dict:
        """
        Computes unified Stress Indicator (0–100) using:
        1) 3D IMU motion gating (|a| > 1.20g or |a| < 0.80g)
        2) Personal Z-score (hr_delta / max(3.5, hr_std_dev)) with Adaptive Context Corridor
        3) Thermal skin-contact validity gate (temp >= 32.0°C)
        4) Per-user IsolationForest multivariate anomaly blend
        """
        if hr is None or hr <= 0:
            return {
                "status": "STANDBY",
                "score": None,
                "explanation": "No active heart rate reading available. Connect your sensor or record telemetry to evaluate stress pattern.",
                "contributing_signals": [],
                "is_exertion_filtered": False,
                "ml_model": {"trained": False, "sample_count": 0},
                "baseline_comparison": None,
                "context_adjustment": {"offset_bpm": round(float(context_offset_bpm or 0.0), 1), "reason": context_reason or "", "effective_resting_hr": None},
            }

        user_b = user_baseline or {}
        rhr = float(user_b.get("resting_hr") or user_b.get("restingHr") or self.baseline["resting_hr"])
        rtemp = float(user_b.get("resting_temp") or user_b.get("restingTemp") or self.baseline["resting_temp"])
        hr_sd = max(3.5, float(user_b.get("hr_std_dev") or user_b.get("hrStdDev") or user_b.get("hr_variance") or self.baseline["hr_std_dev"]))
        ctx_offset = max(0.0, float(context_offset_bpm or 0.0))
        effective_rhr = rhr + ctx_offset

        accel_mag = float(accel_magnitude) if accel_magnitude is not None else 1.0
        hr_val = float(hr)
        hr_delta = hr_val - effective_rhr
        z_score = hr_delta / hr_sd

        active_activities = {"Walking", "Climbing Stairs", "Gym", "Running", "Active", "Exercise"}
        is_active = (accel_mag > 1.20) or (accel_mag < 0.80) or bool(is_moving) or (activity in active_activities)
        is_exertion_explained = is_active and ((hr_val - rhr) > 0)

        ml_info = self._score_with_isolation_forest(user_id, hr_val, temp, accel_mag, rtemp)
        contributing_signals: List[str] = []
        if ctx_offset > 0:
            reason_lbl = context_reason or "Check-in context"
            contributing_signals.append(
                f"Adaptive Context Corridor active (+{ctx_offset:.1f} BPM tolerance for {reason_lbl}) preventing false alert"
            )
        base_score = 16.0
        score = base_score

        if is_exertion_explained:
            contributing_signals.append(f"Heart rate elevation ({(hr_val - rhr):+.1f} BPM) explained by movement ({activity})")
            contributing_signals.append(f"3D IMU exertion gate active ({round(accel_mag, 2)}g)")
            score = min(34.0, base_score + max(0.0, hr_val - rhr) * 0.10)
            state = "LOW"
            explanation = "Elevated heart rate aligns cleanly with physical movement rather than resting strain."
        else:
            # Continuous, strictly monotonic Z-score curve (zero boundary jumps)
            if z_score <= 0.0:
                contributing_signals.append(f"Resting pulse within personal corridor ({round(effective_rhr, 1)} ± {round(hr_sd, 1)} BPM)")
                score += max(-4.0, z_score * 2.5)
            elif z_score <= 1.2:
                contributing_signals.append(f"Resting pulse within personal corridor ({round(effective_rhr, 1)} ± {round(hr_sd, 1)} BPM)")
                score += z_score * 14.0
            elif z_score <= 2.4:
                contributing_signals.append(f"Mild resting elevation (+{round(hr_delta, 1)} BPM, +{round(z_score, 1)}σ) with low motion")
                score += 16.8 + (z_score - 1.2) * 20.0
            elif z_score <= 4.0:
                contributing_signals.append(f"Elevated resting pulse (+{round(hr_delta, 1)} BPM, +{round(z_score, 1)}σ) while still")
                score += 40.8 + (z_score - 2.4) * 18.0
            else:
                contributing_signals.append(f"High resting outlier (+{round(hr_delta, 1)} BPM, +{round(z_score, 1)}σ) while still")
                score += 69.6 + min(14.0, (z_score - 4.0) * 6.0)

            # Thermal supporting signal ONLY when probe has true skin contact (>= 32.0°C)
            if temp is not None:
                tp = float(temp)
                if 32.0 <= tp <= 43.0:
                    temp_delta = tp - rtemp
                    if abs(temp_delta) >= 0.5:
                        score += min(15.0, abs(temp_delta) * 8.0)
                        contributing_signals.append(f"Skin temperature shift ({temp_delta:+.1f}°C vs baseline)")
                elif tp < 32.0:
                    contributing_signals.append(f"Cool ambient LM35 reading ({tp:.1f}°C < 32°C) excluded from thermal strain")

            # Multivariate Isolation Forest contribution (only boosts if heart rate also above normal)
            if ml_info["trained"] and ml_info["anomaly_flag"] and hr_delta > 3.0:
                ml_pts = round(ml_info["ml_intensity"] * 12.0, 1)
                score += ml_pts
                contributing_signals.append(
                    f"Personal IsolationForest detected multivariate deviation ({ml_info['sample_count']} calm baseline rows)"
                )

            # Recent check-in context (strictly secondary supporting signal)
            if z_score > 0.75:
                if checkin_mood and checkin_mood.strip().lower() in {"difficult", "poor", "stressed", "anxious", "unwell"}:
                    score += 8.0
                    contributing_signals.append("Recent check-in notes elevated fatigue/strain")
                if checkin_notes:
                    lower_notes = checkin_notes.lower()
                    if any(w in lower_notes for w in ["poor sleep", "insomnia", "tired", "headache", "overworked", "stressed", "fatigue"]):
                        score += 6.0
                        contributing_signals.append("Recent reflection mentions sleep loss or fatigue")

            if observation_mode:
                score = min(score, 62.0)
                contributing_signals.append("Observation Mode active: dampened until 3–7 day baseline matures")

            preview_score = int(round(min(100.0, max(0.0, score))))
            if preview_score >= 70:
                state = "POSSIBLE STRESS"
                explanation = "Multiple resting signals sit well above your learned baseline while movement is minimal."
            elif preview_score >= 40:
                state = "ELEVATED"
                explanation = "Resting heart rate is moderately above your normal pattern during low physical movement."
            else:
                state = "LOW"
                explanation = "Current readings sit comfortably inside your personal resting baseline."

        final_score = int(round(min(100.0, max(0.0, score))))
        return {
            "status": state,
            "score": final_score,
            "explanation": explanation,
            "contributing_signals": contributing_signals,
            "is_exertion_filtered": is_exertion_explained,
            "ml_model": ml_info,
            "context_adjustment": {
                "offset_bpm": round(ctx_offset, 1),
                "reason": context_reason or "",
                "effective_resting_hr": round(effective_rhr, 1),
            },
            "baseline_comparison": {
                "resting_hr": round(rhr, 1),
                "effective_resting_hr": round(effective_rhr, 1),
                "current_hr": round(hr_val, 1),
                "hr_delta": round(hr_delta, 1),
                "z_score": round(z_score, 2),
                "resting_temp": round(rtemp, 1),
                "current_temp": round(float(temp), 1) if temp is not None else None,
                "accel_magnitude": round(accel_mag, 2),
            },
        }


def test_stress_algorithm_logic():
    """Verifies real Z-score, ambient temp gate, motion gate, and IsolationForest integration."""
    eng = PersonalizedPhysiologicalEngine()
    base = {"resting_hr": 64.0, "resting_temp": 36.6, "hr_std_dev": 4.8}

    s1 = eng.calculate_stress_indicator(hr=66.0, temp=36.5, accel_magnitude=1.0, user_baseline=base)
    assert s1["status"] == "LOW" and s1["score"] < 30, f"Expected calm LOW, got {s1}"

    s2 = eng.calculate_stress_indicator(hr=78.0, temp=31.0, accel_magnitude=0.99, user_baseline=base)
    assert s2["status"] == "ELEVATED" and s2["score"] < 70, f"Expected cool probe exclusion & ELEVATED, got {s2}"

    s3 = eng.calculate_stress_indicator(hr=96.0, temp=37.4, accel_magnitude=1.0, user_baseline=base, checkin_mood="Stressed")
    assert s3["status"] == "POSSIBLE STRESS" and s3["score"] >= 70, f"Expected POSSIBLE STRESS, got {s3}"

    s4 = eng.calculate_stress_indicator(hr=104.0, temp=36.8, accel_magnitude=1.45, activity="Walking", user_baseline=base)
    assert s4["status"] == "LOW" and s4["is_exertion_filtered"] is True, f"Expected walking exertion LOW, got {s4}"

    # Verify real per-user IsolationForest training & scoring
    calm_rows = [
        {"heart_rate": 63.0 + (i % 5) - 2, "temperature": 36.6, "accel_magnitude": 1.0, "activity_state": "Resting"}
        for i in range(20)
    ]
    fit_res = eng.fit_personal_model("test_u1", calm_rows)
    assert fit_res["trained"] is True and fit_res["sample_count"] == 20, f"Expected trained IF, got {fit_res}"
    s5 = eng.calculate_stress_indicator(hr=96.0, temp=37.4, accel_magnitude=1.0, user_baseline=base, user_id="test_u1")
    assert s5["ml_model"]["trained"] is True and s5["status"] == "POSSIBLE STRESS", f"Expected trained IF outlier, got {s5}"

    # Verify Adaptive Context Corridor (+5.0 BPM tolerance prevents false mild elevation)
    s6 = eng.calculate_stress_indicator(hr=71.0, temp=36.6, accel_magnitude=1.0, user_baseline=base, context_offset_bpm=5.0, context_reason="Caffeine")
    assert s6["status"] == "LOW" and s6["context_adjustment"]["offset_bpm"] == 5.0, f"Expected LOW with context offset, got {s6}"
    return {
        "normal": s1["score"],
        "warm_probe_excluded": s2["score"],
        "multi_signal_rest": s3["score"],
        "walking_gated": s4["score"],
        "if_outlier": s5["score"],
        "context_tolerant": s6["score"],
    }
