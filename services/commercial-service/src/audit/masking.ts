export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return email ?? null;
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return phone ?? null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  const keepEnd = digits.slice(-2);
  const keepStart = phone.startsWith('+') ? `+${digits.slice(0, 2)} ` : '';
  return `${keepStart}*****-**${keepEnd}`;
}

export interface PersonalFields {
  email?: string | null;
  phone?: string | null;
}

export function applyMask<T extends PersonalFields>(row: T, unmasked: boolean): T {
  if (unmasked) return row;
  return { ...row, email: maskEmail(row.email), phone: maskPhone(row.phone) };
}
