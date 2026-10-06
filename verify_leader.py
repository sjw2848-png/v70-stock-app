"""Usage: python verify_leader.py downloaded-leader-audit.json"""
import argparse
import json
from leader_engine import replay
p=argparse.ArgumentParser();p.add_argument('audit_file');args=p.parse_args()
with open(args.audit_file,encoding='utf-8') as f: result=replay(json.load(f))
print(json.dumps({k:result[k] for k in ['model','market','code','score','label','coverage_points','input_sha256','gates']},ensure_ascii=False,indent=2))
