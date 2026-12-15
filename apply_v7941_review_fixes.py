from pathlib import Path

def replace_once(path, old, new):
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    count = text.count(old)
    if count == 0:
        if new in text:
            return
        raise SystemExit(f"PATCH ERROR: expected text not found in {path}: {old[:90]!r}")
    if count != 1:
        raise SystemExit(f"PATCH ERROR: expected one match in {path}, found {count}: {old[:90]!r}")
    p.write_text(text.replace(old, new), encoding="utf-8")

def replace_all(path, old, new):
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    if old not in text:
        if new in text:
            return
        raise SystemExit(f"PATCH ERROR: expected text not found in {path}: {old[:90]!r}")
    p.write_text(text.replace(old, new), encoding="utf-8")

# A long-term technical score is not a fundamental-quality rating or a buy signal.
replace_once(
    "engine.py",
    "    if score >= 72:\n        action = '🟢 장기 분할매수 후보'\n    elif score >= 55:\n        action = '🟡 장기 관찰·소액분할'\n    else:\n        action = '🔴 장기 신규매수 보류'",
    "    if score >= 72:\n        action = '🟢 장기 기술조건 양호'\n    elif score >= 55:\n        action = '🟡 장기 기술조건 관찰'\n    else:\n        action = '🔴 장기 기술조건 미달'"
)
replace_once(
    "engine.py",
    "        'score': round(score, 1), 'action': action, 'reasons': reasons[:4],",
    "        'score': round(score, 1), 'score_basis': '중장기 이동평균·60일 수익률·모멘텀 기반 기술 적합도; 재무·공식 위험 미반영',\n        'qty_basis': 'budget_only_reference', 'action': action, 'reasons': reasons[:4],"
)
replace_once(
    "engine.py",
    "        qlabel='💎 장기 우량 ETF 후보' if market=='ETF' else '💎 장기 우량주 후보'\n        qreason='중장기 추세·유동성·변동성 기준 통과 · 실적 확인 전'",
    "        qlabel='🔎 장기 기술 ETF 후보 · 재무 미검증' if market=='ETF' else '🔎 장기 기술 후보 · 재무 미검증'\n        qreason='중장기 추세·유동성·변동성 1차 통과 · 재무제표·공식 위험·현금흐름 검증 전 (우량 확정 아님)'"
)
replace_once(
    "engine.py",
    "일봉/거래량 기반이라 장중 호가·체결강도 확인 없이 즉시 매수하면 안 됩니다.",
    "일봉/거래량 기반 참고 후보입니다. 참고수량은 예산·손실한도 계산값이며 주문 수량이 아닙니다. 장중 호가·체결강도 확인 없이 매수하면 안 됩니다."
)

# Make the long-term area accurately describe a technical screening list.
replace_once(
    "templates/index.html",
    "<span>💎 장기 우량</span>",
    "<span>🔎 장기 기술후보</span>"
)
replace_once(
    "templates/index.html",
    "<b>💎 장기 우량주 후보</b><span>단기 거래량·뉴스와 분리해 중장기 추세·유동성·변동성을 통과한 종목만 표시</span>",
    "<b>🔎 중장기 기술 후보</b><span>중장기 추세·유동성·변동성 기반 1차 선별 · 재무·공식 위험 검증 전</span>"
)
replace_once(
    "templates/index.html",
    "분석 후 장기 우량 후보를 표시합니다.",
    "현재 기술 기준을 통과한 장기 관찰 후보가 없습니다."
)
replace_once(
    "templates/index.html",
    "※ 여기의 ‘우량 후보’는 차트·유동성 1차 선별입니다. 과거 신호·뉴스·실적은 보조 참고이며, 종목 카드에서 실적을 불러와 ‘💎 실적확인 우량’ 여부를 추가 확인하세요.",
    "※ 이 목록은 차트·유동성 기반 기술 후보입니다. 재무제표·공식 위험·현금흐름·밸류에이션 검증을 마친 우량주 목록이 아닙니다. 점수는 기술 적합도이며 수익확률이나 매수 신호가 아닙니다."
)
replace_once(
    "templates/index.html",
    "<b>💎 섹터별 장기 우량</b>",
    "<b>🔎 섹터별 장기 기술 후보</b>"
)
replace_once(
    "templates/index.html",
    ">💎 장기 우량</button>",
    ">🔎 장기 기술후보</button>"
)

# Show the basis of long-term scores and quantities on the cards.
replace_once(
    "static/app.js",
    "<strong>${lp.score||'-'}점 · ${lp.qty||0}주</strong>",
    "<strong>기술 적합도 ${lp.score??'-'}점 · 예산 환산 ${lp.qty||0}주</strong>"
)
replace_once(
    "static/app.js",
    "<small>${escapeText(x.long_quality_reason||'')} · 장기예산 ${fmt(lp.budget_krw||0)}원</small>",
    "<small>${escapeText(x.long_quality_reason||'')} · 장기예산 ${fmt(lp.budget_krw||0)}원 · 예산 환산 참고치이며 매수 수량 아님</small>"
)
replace_all(
    "static/app.js",
    "💎 장기 우량 후보",
    "🔎 장기 기술 후보"
)
def replace_optional(path, old, new):
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    if old in text:
        p.write_text(text.replace(old, new), encoding="utf-8")
    else:
        print(f"OPTIONAL UI label not present in {path}; data-side warning remains active")

replace_optional("static/app.js", "최대 소액수량", "조건 충족 시 참고수량")

print("V79.4.1 review fixes applied: technical-only long-term labeling, budget-only quantity disclosure, and scalp quantity disclaimer.")
