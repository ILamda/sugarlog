import { baseType, MED_NOUN, INJ_WORD, type Cx } from './classify';

export function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/KG|Kg|kG/g, 'kg')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}

const CONNECTIVE = /(고|구|며|면서|는데|었고|았고)\s+/g;

function splitConnective(s: string, rxs: Cx): string[] {
  for (const m of s.matchAll(CONNECTIVE)) {
    const cut = m.index! + m[0].length;
    const left = s.slice(0, cut).trim();
    const right = s.slice(cut).trim();
    if (!left || !right) continue;
    if (baseType(left, rxs) === 'note') continue;
    const rightParts = splitConnective(right, rxs);
    // "점심 먹고 2시간 혈당 178"은 식후 혈당 한 건 (먹은 것은 따로 뽑아낸다)
    if (baseType(left, rxs) === 'food' && baseType(rightParts[0], rxs) === 'glucose') continue;
    // 뒤쪽을 못 알아들어도 내용이 있으면 따로 남긴다 (메모로라도 보존)
    if (baseType(rightParts[0], rxs) === 'note' && right.replace(/\s/g, '').length < 4) continue;
    return [left, ...rightParts];
  }
  return [s];
}

const SLOT_TOKEN = /^(아침|점심|저녁|밤|자기\s*전)$/;

/** 한 절에 서로 다른 종류의 키워드가 둘 이상이면 키워드 앞에서 자른다 */
function splitAnchors(s: string, rxs: Cx): string[] {
  const idx: number[] = [];
  const find = (re: RegExp) => { const m = s.match(re); return m ? m.index! : -1; };
  const w = find(/몸무게|체중/);
  const g = find(/공복\s*혈당|식후\s*혈당|혈당|공복/);
  const b = find(/혈압/);
  const i = find(INJ_WORD);
  let md = find(MED_NOUN);
  if (md >= 0) {
    // 약 단어가 든 낱말의 시작으로, 앞 낱말이 시간대면 그것까지 포함
    let start = s.lastIndexOf(' ', md) + 1;
    const prev = s.slice(0, Math.max(0, start - 1));
    const pStart = prev.lastIndexOf(' ') + 1;
    if (SLOT_TOKEN.test(prev.slice(pStart).replace(/에$/, ''))) start = pStart;
    md = start;
  }
  for (const x of [w, g, b, i, md]) if (x >= 0) idx.push(x);
  if (idx.length < 2) return [s];
  idx.sort((a, c) => a - c);
  const cuts = [0, ...idx.slice(1), s.length];
  const parts: string[] = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const p = s.slice(cuts[k], cuts[k + 1]).trim();
    if (p) parts.push(p);
  }
  // 잘린 조각이 모두 의미가 있을 때만 채택
  return parts.every((p) => baseType(p, rxs) !== 'note') ? parts : [s];
}

export function splitClauses(text: string, rxs: Cx): string[] {
  const primary = normalize(text)
    .split(/\n|[,;，、]|\s\/\s|그리고|(?<!\d)\.(?!\d)|(?<=\d)\.(?=\s|$)/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const p of primary)
    for (const c of splitConnective(p, rxs))
      out.push(...splitAnchors(c, rxs));
  return out;
}
