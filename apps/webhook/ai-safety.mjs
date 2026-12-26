// Defense in depth. The model never gets a database key, tool access or a recipient field.
export function sensitiveText(text) {
  const value = text.normalize('NFKC');
  return /\b(?:password|passcode|otp|cvv|cvc|secret key|access token|mot de passe|code de vérification)\b|كلمة المرور|رمز التحقق|الرقم السري/iu.test(value)
    || /(?:\p{Nd}[ .-]?){13,19}|sb_secret_|\bBearer\s+\S+/iu.test(value);
}

export function validChoice(choice, format) {
  if (!choice || typeof choice !== 'object' || Object.keys(choice).length !== 3) return false;
  const {language,selection,reply} = choice;
  if (!format.properties.language.enum.includes(language) ||
      !format.properties.selection.enum.includes(selection) || typeof reply !== 'string') return false;
  // Prices, order details and approved policy answers have dedicated code paths.
  if (selection !== 'CHAT') return true;
  return reply.length <= 1000 && !sensitiveText(reply)
    && !/https?:\/\/|www\.|\bAT[- ]?\d|\bMAD\b|درهم|\btracking code\b|\bcode de suivi\b|رمز التتبع/iu.test(reply);
}
