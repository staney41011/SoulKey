import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch, MagicMock
from modal_qa_worker import explicit_qa_scope, check_qa_budget, budgeted_model

class PeriodBudgetTest(unittest.TestCase):
    def test_exact_month_and_period(self):
        with patch.dict("os.environ",{"SOULKEY_MODAL_QA_PERIOD_AUTHORIZATION":"P267:2026-12"},clear=True):
            now=datetime(2026,12,26,tzinfo=timezone.utc)
            self.assertTrue(explicit_qa_scope({"task_id":"P267-L01"},now))
            for t in ("P266-L01","P268-L01","P267-L05","P267-L99"):
                self.assertFalse(explicit_qa_scope({"task_id":t},now))
            self.assertFalse(explicit_qa_scope({"task_id":"P267-L01"},datetime(2027,1,1,tzinfo=timezone.utc)))
    def test_live_billing_fails_closed(self):
        summary=MagicMock()
        modal=SimpleNamespace(Workspace=SimpleNamespace(from_context=lambda:SimpleNamespace(billing=SimpleNamespace(summary=summary))))
        with patch.dict("os.environ",{},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=True):
            for used,billed in [("25.01","0"),("13.59","0.01"),("NaN","0"),("-1","0")]:
                summary.return_value=SimpleNamespace(metered_cost=Decimal(used),billed_cost=Decimal(billed))
                with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"})
            summary.return_value=SimpleNamespace(metered_cost=Decimal("13.59"),billed_cost=Decimal("0"))
            check_qa_budget(modal,{"task_id":"P267-L01"})
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"},smoke=True)
            summary.side_effect=OSError()
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"})
    def test_parallel_aggregate_reserve(self):
        summary=MagicMock()
        modal=SimpleNamespace(Workspace=SimpleNamespace(from_context=lambda:SimpleNamespace(billing=SimpleNamespace(summary=summary))))
        with patch.dict("os.environ",{"MODE":"period_job"},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=True):
            summary.return_value=SimpleNamespace(metered_cost=Decimal("23.01"),billed_cost=Decimal("0"))
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"})
            summary.return_value=SimpleNamespace(metered_cost=Decimal("22.99"),billed_cost=Decimal("0"))
            check_qa_budget(modal,{"task_id":"P267-L02"})
    def test_paid_scope_and_dual_ceiling(self):
        summary=MagicMock()
        modal=SimpleNamespace(Workspace=SimpleNamespace(from_context=lambda:SimpleNamespace(billing=SimpleNamespace(summary=summary))))
        env={"MODE":"period_job","SOULKEY_MODAL_QA_PAID_AUTHORIZATION":"P267:2026-12:6"}
        with patch.dict("os.environ",env,clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=True):
            for used,billed in [("29.51","0"),("25","1.51"),("25","NaN"),("25","-1")]:
                summary.return_value=SimpleNamespace(metered_cost=Decimal(used),billed_cost=Decimal(billed))
                with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"})
            summary.return_value=SimpleNamespace(metered_cost=Decimal("22.54"),billed_cost=Decimal("0"))
            check_qa_budget(modal,{"task_id":"P267-L01"})
            summary.return_value=SimpleNamespace(metered_cost=Decimal("29.50"),billed_cost=Decimal("1.50"))
            check_qa_budget(modal,{"task_id":"P267-L02"})
            summary.return_value=SimpleNamespace(metered_cost=Decimal("28"),billed_cost=Decimal("0"))
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P268-L01"})
        with patch.dict("os.environ",env,clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=False):
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):check_qa_budget(modal,{"task_id":"P267-L01"})
    def test_only_explicit_real_job_enters_model(self):
        with patch.dict("os.environ",{},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=True),patch("modal_qa_worker.run_model",return_value=[1]) as run:
            self.assertEqual(budgeted_model({"task_id":"P267-L01"}),([1],"modal"))
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budgeted_model({"task_id":"P267-L01"},smoke=True)
            self.assertEqual(run.call_count,1)
        with patch.dict("os.environ",{},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=False):
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budgeted_model({"task_id":"P267-L01"})

if __name__=="__main__":unittest.main()
