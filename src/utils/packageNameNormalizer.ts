/**
 * Maps legacy Strike Boxing shorthand package names cleanly while leaving
 * Inzan Athletics package names 100% verbatim.
 */
export function mapOldToNewPackage(oldName: string, client: any, tenantId?: string): string {
  if (!oldName) return oldName;

  const effectiveTenant = String(tenantId || '').trim().toLowerCase();
  if (effectiveTenant.includes('inzan')) {
    return oldName;
  }

  const name = oldName.trim().toUpperCase();

  // Exact match or simple case normalize (Strike Boxing legacy catalog)
  if (name === '10 S GT (ADULT)' || name === '10 S GT (ADULTS)') return '10 S GT (Adult)';
  if (name === '20 S GT (ADULT)' || name === '20 S GT (ADULTS)') return '20 S GT (Adult)';
  if (name === '30 S GT (ADULT)' || name === '30 S GT (ADULTS)') return '30 S GT (Adult)';
  if (name === '5 S GT(ADULT)' || name === '5 S GT (ADULT)') return '5 S GT (Adult)';

  if (name === '6MONTHS UNLIMITED' || name === '6 MONTHS UNLIMITED') return '6 Month';

  // Kids/Juniors combined packages
  if (name.includes('KIDS/JUNIORS')) {
    const type = (client?.typeOfClient || client?.memberCategory || '').toUpperCase();
    const isJunior = type.includes('JUNIOR');
    if (name.includes('10 S')) return isJunior ? '10 S GT (Juniors)' : '10 S GT (Kids)';
    if (name.includes('20 S')) return isJunior ? '20 S GT (Juniors)' : '20 S GT (Kids)';
    if (name.includes('30 S')) return isJunior ? '30 S GT (Juniors)' : '30 S GT (Kids)';
  }

  // Raw session counts (Historically Strike PT)
  if (name.includes('SESSIONS') || name.includes('SESSION PRIVATE')) {
    const numMatch = name.match(/\d+/);
    if (numMatch) {
      const num = parseInt(numMatch[0], 10);
      if (num <= 7) return '5 S PT';
      if (num <= 15) return '10 S PT';
      if (num <= 25) return '20 S PT';
      return '30 S PT';
    }
  }

  // Deposits or Complete Payments
  if (name.includes('DEPOSIT') || name.includes('DEPOSITE') || name.includes('COMPLETE PAYMENT')) {
    if (name.includes('10 S GT') || name.includes('10S GT')) return '10 S GT (Adult)';
    if (name.includes('10 S PT') || name.includes('10S PT')) return '10 S PT';
    if (name.includes('20 S PT') || name.includes('20S PT')) return '20 S PT';
  }

  return oldName;
}
