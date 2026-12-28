// A referral identifies an introducer. It never grants membership.
export function referralFromSearch(search: string) {
  const params = new URLSearchParams(search);
  const codes = params.getAll('ref');
  if (params.has('invite') || codes.length !== 1) return '';
  const code = codes[0].trim().toUpperCase();
  return /^KY-[0-9A-F]{12}$/.test(code) ? code : '';
}

export function referralLink(code: string) {
  const url = new URL('https://khaanehyar.ir/');
  url.searchParams.set('ref', code);
  return url.href;
}
