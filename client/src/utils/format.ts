const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
export function formatRub(kop: number | null) {
  if (kop === null) return '—';
  const value = Math.abs(Math.round(kop));
  const tail = value % 100;
  return `${kop < 0 ? '−' : ''}${group((value - tail) / 100)}${tail ? ',' + String(tail).padStart(2, '0') : ''}\u00a0₽`;
}
export function parseRub(input: string) {
  if (!/^\d+([.,]\d{1,2})?$/.test(input)) return NaN;
  const [rub, fraction = ''] = input.split(/[.,]/);
  const kop = Number(rub + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(kop) ? kop : NaN;
}
export const formatPct = (v: number | null, digits = 2) => v === null ? '—' : v.toFixed(digits).replace('-', '−').replace('.', ',') + '%';
export const formatDateRu = (iso: string) => iso.split('-').reverse().join('.');
export const shortDate = (iso: string) => formatDateRu(iso).slice(0, 5);
export function count(n: number, words: [string,string,string]) {
  return `${n} ${words[new Intl.PluralRules('ru').select(n) === 'one' ? 0 : new Intl.PluralRules('ru').select(n) === 'few' ? 1 : 2]}`;
}
