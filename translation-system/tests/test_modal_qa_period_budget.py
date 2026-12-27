import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch, MagicMock
from modal_qa_worker import explicit_qa_scope, check_qa_budget, budgeted_model, sprint_p267_direct_audio, continue_after_qa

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
    def test_direct_audio_sprint_no_model_calls(self):
        with patch("modal_qa_worker.bridge",side_effect=[{"result":{"queued":2}},{"reason":"all_lessons_delivered","result":{}}]) as bridge,patch("modal_qa_worker.time.sleep") as sleep,patch("modal_qa_worker.run_model") as gpu:
            sprint_p267_direct_audio()
            assert bridge.call_count==2
            assert all(c.args==("p267_direct_audio_batch","") and c.kwargs=={"task_id":"P267"} for c in bridge.call_args_list)
            gpu.assert_not_called()
            sleep.assert_called_once_with(40)
    def test_future_qa_completion_handoff(self):
        req={"task_id":"P268-L03","language":"es"}
        with patch("modal_qa_worker.bridge",return_value={"result":{"queued":1}}) as bridge:
            continue_after_qa(req,{"approved":True},"job")
            self.assertEqual([c.args[0] for c in bridge.call_args_list],["modal_qa_refill_period","audio"])
            self.assertEqual(bridge.call_args_list[0].kwargs["task_id"],"P268")
            self.assertEqual(bridge.call_args_list[1].kwargs,{"task_id":"P268-L03","lang":"es"})
        with patch("modal_qa_worker.bridge",return_value={}) as bridge:
            continue_after_qa(req,{"approved":False},"job")
            self.assertEqual(bridge.call_count,1)
        with patch("modal_qa_worker.bridge",side_effect=RuntimeError("bridge_rejected")) as bridge:
            continue_after_qa(req,{"approved":True},"job")
            self.assertEqual(bridge.call_count,1)
        with patch("modal_qa_worker.bridge") as bridge:
            continue_after_qa({"task_id":"P267-L01","language":"es"},{"approved":True},"job")
            bridge.assert_not_called()
    def test_only_explicit_real_job_enters_model(self):
        with patch.dict("os.environ",{},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=True),patch("modal_qa_worker.run_model",return_value=[1]) as run:
            self.assertEqual(budgeted_model({"task_id":"P267-L01"}),([1],"modal"))
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budgeted_model({"task_id":"P267-L01"},smoke=True)
            self.assertEqual(run.call_count,1)
        with patch.dict("os.environ",{},clear=True),patch("modal_qa_worker.explicit_qa_scope",return_value=False):
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budgeted_model({"task_id":"P267-L01"})

if __name__=="__main__":unittest.main()
