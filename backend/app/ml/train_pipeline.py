"""Machine Learning Training and Comparative Evaluation Pipeline for OP-PRIOR / MedQueue AI.

Trains and compares:
1. AdaBoost Classifier (Primary Candidate)
2. XGBoost Classifier (Primary Candidate)
3. Random Forest Classifier
4. Gradient Boosting Classifier

Enforces:
- Strict target leakage blacklist (NO 'disposition', NO 'ed_los_hours').
- Stratified validation splits.
- Clinical safety evaluation: Accuracy, Precision, Recall, Macro F1, ROC-AUC,
  Critical-class (Acuity 1) Recall, High-priority (Acuity 2) Recall, and
  Emergency False-Negative Rate (true Acuity 1-2 missed as 3-5).
- Champion selection prioritizes Critical/High recall + Macro F1 (never accuracy alone).
"""
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
from typing import Dict, List, Tuple
import joblib
import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.ensemble import (
    AdaBoostClassifier,
    GradientBoostingClassifier,
    RandomForestClassifier,
)
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.tree import DecisionTreeClassifier
from sklearn.utils.class_weight import compute_sample_weight
from xgboost import XGBClassifier

from app.ml.dataset_loader import (
    TARGET_LEAKAGE_COLUMNS,
    prepare_train_val_split,
)
from app.ml.preprocessor import build_preprocessor

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s")
logger = logging.getLogger("medqueue.ml.train")


class ZeroIndexedXGBClassifier(BaseEstimator, ClassifierMixin):
    """Wrapper mapping 1-based triage acuity classes (1..5) to 0..4 for XGBoost."""

    def __init__(self, n_estimators: int = 120, max_depth: int = 6, learning_rate: float = 0.1, random_state: int = 42):
        self.n_estimators = n_estimators
        self.max_depth = max_depth
        self.learning_rate = learning_rate
        self.random_state = random_state
        self._model = None
        self.classes_ = np.array([1, 2, 3, 4, 5])

    def fit(self, X, y):
        y_arr = np.asarray(y, dtype=int)
        self.classes_ = np.sort(np.unique(y_arr))
        y_zero = y_arr - 1
        sample_weights = compute_sample_weight(class_weight="balanced", y=y_zero)
        self._model = XGBClassifier(
            n_estimators=self.n_estimators,
            max_depth=self.max_depth,
            learning_rate=self.learning_rate,
            objective="multi:softprob",
            num_class=len(self.classes_),
            eval_metric="mlogloss",
            random_state=self.random_state,
            n_jobs=-1,
        )
        self._model.fit(X, y_zero, sample_weight=sample_weights)
        return self

    def predict(self, X):
        return self._model.predict(X).astype(int) + 1

    def predict_proba(self, X):
        return self._model.predict_proba(X)


def get_artifact_dirs() -> Tuple[Path, Path]:
    backend_root = Path(__file__).resolve().parent.parent.parent
    models_dir = backend_root / "models"
    reports_dir = backend_root / "reports"
    models_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)
    return models_dir, reports_dir


def train_and_evaluate_model(
    model_name: str,
    model_family: str,
    feature_set: str,
    pipeline: Pipeline,
    X_train,
    y_train,
    X_val,
    y_val,
    models_dir: Path,
) -> Dict[str, any]:
    """Train a pipeline, compute comprehensive clinical safety metrics, and serialize."""
    logger.info(f"Training {model_name} ({feature_set})...")
    start_t = datetime.now()
    pipeline.fit(X_train, y_train)
    duration = (datetime.now() - start_t).total_seconds()

    y_pred = pipeline.predict(X_val)
    y_prob = pipeline.predict_proba(X_val)

    macro_f1 = float(f1_score(y_val, y_pred, average="macro"))
    balanced_acc = float(balanced_accuracy_score(y_val, y_pred))
    acc = float(accuracy_score(y_val, y_pred))
    prec = float(precision_score(y_val, y_pred, average="macro", zero_division=0))
    rec = float(recall_score(y_val, y_pred, average="macro", zero_division=0))
    cm = confusion_matrix(y_val, y_pred, labels=[1, 2, 3, 4, 5]).tolist()

    try:
        roc_auc = float(roc_auc_score(y_val, y_prob, multi_class="ovr", average="weighted"))
    except Exception:
        roc_auc = None

    target_names = [
        "Acuity 1 (Critical)",
        "Acuity 2 (Emergent)",
        "Acuity 3 (Urgent)",
        "Acuity 4 (Less Urgent)",
        "Acuity 5 (Non-Urgent)",
    ]
    report_dict = classification_report(
        y_val, y_pred, labels=[1, 2, 3, 4, 5], target_names=target_names, output_dict=True, zero_division=0
    )

    per_class_f1 = {
        f"Acuity_{i}": float(report_dict[name]["f1-score"])
        for i, name in enumerate(target_names, start=1)
    }

    critical_recall = float(report_dict["Acuity 1 (Critical)"]["recall"])
    high_recall = float(report_dict["Acuity 2 (Emergent)"]["recall"])

    # Emergency False-Negative Rate: true Acuity 1 or 2 predicted as Acuity 3, 4, or 5
    y_val_arr = np.asarray(y_val)
    y_pred_arr = np.asarray(y_pred)
    emerg_mask = y_val_arr <= 2
    emerg_total = int(np.sum(emerg_mask))
    emerg_missed = int(np.sum(emerg_mask & (y_pred_arr > 2)))
    emergency_fnr = float(emerg_missed / emerg_total) if emerg_total > 0 else 0.0

    model_file = models_dir / f"{model_name}.joblib"
    joblib.dump(pipeline, model_file)
    logger.info(
        f"Saved {model_name}: Macro F1={macro_f1:.4f}, Acc={acc:.4f}, "
        f"CritRecall={critical_recall:.4f}, EmergFNR={emergency_fnr:.4f}"
    )

    return {
        "model_name": model_name,
        "model_family": model_family,
        "feature_set": feature_set,
        "training_duration_sec": round(duration, 2),
        "macro_f1": round(macro_f1, 4),
        "balanced_accuracy": round(balanced_acc, 4),
        "accuracy": round(acc, 4),
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "roc_auc": round(roc_auc, 4) if roc_auc is not None else None,
        "critical_recall": round(critical_recall, 4),
        "high_recall": round(high_recall, 4),
        "emergency_fnr": round(emergency_fnr, 4),
        "per_class_f1": per_class_f1,
        "confusion_matrix": cm,
        "artifact_file": str(model_file.name),
    }


def run_full_training_pipeline(max_rows: int = 35000) -> Dict[str, any]:
    """Execute dataset splitting, training of AdaBoost, XGBoost, RF, GB, and report generation."""
    models_dir, reports_dir = get_artifact_dirs()

    splits = prepare_train_val_split(max_rows=max_rows, val_size=0.2, random_state=42)
    X_train_b = splits["X_train_b"]
    X_val_b = splits["X_val_b"]
    y_train = splits["y_train"]
    y_val = splits["y_val"]
    features_a = splits["features_a"]
    features_b = splits["features_b"]

    preprocessor_b = build_preprocessor(features_b)

    meta_info = {
        "features_a": features_a,
        "features_b": features_b,
        "target_classes": [1, 2, 3, 4, 5],
        "class_labels": {
            1: "Critical / Immediate Resuscitation",
            2: "Emergent / High",
            3: "Urgent / Medium",
            4: "Less Urgent / Low",
            5: "Non-Urgent / Low",
        },
        "target_leakage_safeguards": TARGET_LEAKAGE_COLUMNS,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "train_samples": len(y_train),
        "val_samples": len(y_val),
    }
    with open(models_dir / "pipeline_metadata.json", "w") as f:
        json.dump(meta_info, f, indent=2)

    model_configs = [
        (
            "model_b_adaboost",
            "AdaBoost Classifier",
            "Model B (History-Aware)",
            Pipeline([
                ("prep", preprocessor_b),
                ("clf", AdaBoostClassifier(
                    estimator=DecisionTreeClassifier(max_depth=3, class_weight="balanced", random_state=42),
                    n_estimators=80,
                    learning_rate=0.6,
                    random_state=42,
                )),
            ]),
        ),
        (
            "model_b_xgboost",
            "XGBoost Classifier",
            "Model B (History-Aware)",
            Pipeline([
                ("prep", preprocessor_b),
                ("clf", ZeroIndexedXGBClassifier(n_estimators=120, max_depth=6, learning_rate=0.1, random_state=42)),
            ]),
        ),
        (
            "model_b_random_forest",
            "Random Forest Classifier",
            "Model B (History-Aware)",
            Pipeline([
                ("prep", preprocessor_b),
                ("clf", RandomForestClassifier(
                    n_estimators=120,
                    max_depth=14,
                    min_samples_split=6,
                    class_weight="balanced",
                    random_state=42,
                    n_jobs=-1,
                )),
            ]),
        ),
        (
            "model_b_gradient_boosting",
            "Gradient Boosting Classifier",
            "Model B (History-Aware)",
            Pipeline([
                ("prep", preprocessor_b),
                ("clf", GradientBoostingClassifier(
                    n_estimators=80,
                    max_depth=4,
                    learning_rate=0.1,
                    random_state=42,
                )),
            ]),
        ),
    ]

    evaluation_results: List[Dict[str, any]] = []
    for name, family, feat_label, pipe in model_configs:
        res = train_and_evaluate_model(
            model_name=name,
            model_family=family,
            feature_set=feat_label,
            pipeline=pipe,
            X_train=X_train_b,
            y_train=y_train,
            X_val=X_val_b,
            y_val=y_val,
            models_dir=models_dir,
        )
        evaluation_results.append(res)

    # Clinical-safety-aware Champion selection:
    # Prioritize Critical Recall + Macro F1 (never accuracy alone)
    sorted_models = sorted(
        evaluation_results,
        key=lambda x: (0.5 * x["critical_recall"] + 0.5 * x["macro_f1"]),
        reverse=True,
    )
    champion = sorted_models[0]["model_name"]
    logger.info(f"CHAMPION MODEL SELECTED: {champion} (CritRecall={sorted_models[0]['critical_recall']}, MacroF1={sorted_models[0]['macro_f1']})")

    champion_pipeline = joblib.load(models_dir / f"{champion}.joblib")
    joblib.dump(champion_pipeline, models_dir / "champion_model.joblib")

    report = {
        "title": "OP-PRIOR / MedQueue AI Clinical Triage ML Evaluation Report",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dataset": "triagegeist",
        "train_samples": len(y_train),
        "val_samples": len(y_val),
        "champion_model": champion,
        "selection_criterion": "0.5 * critical_recall + 0.5 * macro_f1 (clinical safety priority)",
        "target_leakage_safeguards": TARGET_LEAKAGE_COLUMNS,
        "models": evaluation_results,
    }

    report_file = reports_dir / "model_evaluation_report.json"
    with open(report_file, "w") as f:
        json.dump(report, f, indent=2)

    return report


if __name__ == "__main__":
    run_full_training_pipeline()
