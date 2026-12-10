import sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from drive_source_registry import parse_drive_file_link,resolve_registered_link,link_fingerprint

class DriveSourceRegistryTest(unittest.TestCase):
    def test_url(self):
        ident="abcdefghijklmnop"
        a="https://drive.google.com/file/d/"+ident+"/view?usp=sharing"
        b="https://drive.google.com/open?id="+ident
        self.assertEqual(parse_drive_file_link(a),(ident,""))
        self.assertEqual(link_fingerprint(a),link_fingerprint(b))
        for value in ("https://evil.example/file/d/"+ident+"/view",
                      "https://drive.google.com/drive/folders/"+ident,
                      "https://drive.google.com.evil.example/file/d/"+ident):
            with self.assertRaises(ValueError):parse_drive_file_link(value)
    def test_course_mapping(self):
        task={"course_uid":"SKC-000051","youtube_url":"https://youtu.be/opp0r819AMo"}
        link="https://drive.google.com/file/d/abcdefghijklmnop/view"
        rows=[["SKC-000050","other","InRId0vvihw",link],["SKC-000051","one","opp0r819AMo",link]]
        with patch("drive_source_registry.read_values",return_value=rows):
            self.assertEqual(resolve_registered_link(None,task),link)
        with patch("drive_source_registry.read_values",return_value=rows+[rows[1]]):
            with self.assertRaisesRegex(RuntimeError,"duplicate"):resolve_registered_link(None,task)
        with patch("drive_source_registry.read_values",return_value=[["SKC-000051","one","wrong",link]]):
            with self.assertRaisesRegex(RuntimeError,"youtube_changed"):resolve_registered_link(None,task)
        with patch("drive_source_registry.read_values",return_value=[["SKC-000051","one","opp0r819AMo"]]):
            self.assertEqual(resolve_registered_link(None,task),"")
