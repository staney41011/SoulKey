import sys,unittest
from pathlib import Path
from datetime import datetime,timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch,Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from modal_polish_production import explicit_paid_zh_scope,budget

class PaidZhBudget(unittest.TestCase):
    def test_scope(self):
        jan=datetime(2027,1,2,tzinfo=timezone.utc)
        with patch.dict("os.environ",{"SOULKEY_MODAL_ZH_PAID_AUTHORIZATION":"P268:2027-01:6"},clear=True):
            for task in ("P268-L01","P268-L03","P268-L04"):
                self.assertTrue(explicit_paid_zh_scope(task,jan))
            for task in ("P267-L01","P269-L01","P268-L02","P268-L05",None):
                self.assertFalse(explicit_paid_zh_scope(task,jan))
            self.assertFalse(explicit_paid_zh_scope("P268-L01",datetime(2027,2,1,tzinfo=timezone.utc)))
    def test_guard(self):
        summary=Mock()
        modal=SimpleNamespace(Workspace=SimpleNamespace(from_context=lambda:SimpleNamespace(billing=SimpleNamespace(summary=summary))))
        with patch("modal_polish_production.explicit_paid_zh_scope",return_value=True):
            for used,billed in (("0.29","0"),("29","1")):
                summary.return_value=SimpleNamespace(metered_cost=Decimal(used),billed_cost=Decimal(billed))
                budget(modal,"5","P268-L01")
            for used,billed in (("29.01","0"),("20","1.01"),("0.2","0.3"),("NaN","0"),("0","-1")):
                summary.return_value=SimpleNamespace(metered_cost=Decimal(used),billed_cost=Decimal(billed))
                with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):
                    budget(modal,"5","P268-L01")
            summary.side_effect=OSError()
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):
                budget(modal,"4","P268-L01")
        with patch.dict("os.environ",{},clear=True):
            with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budget(modal,"5","P269-L01")
if __name__=="__main__":unittest.main()
