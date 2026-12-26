import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gemini_engine import parse_glossary_rows, relevant_glossary, glossary_prompt

class TestGlossaryAliases(unittest.TestCase):
    def test_contextual_alias_only_for_chinese_review(self):
        row = ["天恩師德", "宗教術語", "開場致謝", "gratitude", "", "", "", "", "TRUE",
               "別名：天恩十德，天恩詩德"]
        terms = parse_glossary_rows([row])
        self.assertEqual(terms[0]["aliases"], ["天恩十德", "天恩詩德"])
        self.assertEqual(relevant_glossary(terms, "感謝天恩十德", None), terms)
        self.assertEqual(relevant_glossary(terms, "感謝天恩十德", "es"), [])
        self.assertIn("不可無條件替換", glossary_prompt(terms))
        self.assertEqual(relevant_glossary(terms, "gratitude", "es"), terms)

    def test_no_invented_mapping(self):
        terms = parse_glossary_rows([["修道", "宗教術語"]])
        self.assertFalse(terms[0]["aliases"])
        self.assertFalse(relevant_glossary(terms, "修班", None))

if __name__ == "__main__":
    unittest.main()
