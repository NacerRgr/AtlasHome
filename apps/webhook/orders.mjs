import { reviewReply } from './policies.mjs';

const words = {
  en: {
    ask: 'Please send one order reference in the format AT-1234 from the WhatsApp number used at checkout.',
    denied: 'I couldn’t verify that order. Check the reference and use the WhatsApp number from checkout, or contact support.',
    processing: 'Your order is being prepared.', shipped: 'Your order has shipped.',
    delivered: 'Your order was delivered.', cancelled: 'Your order was cancelled.', tracking: 'Tracking code',
  },
  fr: {
    ask: 'Envoyez une seule référence au format AT-1234 depuis le numéro WhatsApp utilisé lors de la commande.',
    denied: 'Je ne peux pas vérifier cette commande. Vérifiez la référence et le numéro WhatsApp utilisé lors de la commande ou contactez le support.',
    processing: 'Votre commande est en préparation.', shipped: 'Votre commande a été expédiée.',
    delivered: 'Votre commande a été livrée.', cancelled: 'Votre commande a été annulée.', tracking: 'Code de suivi',
  },
  ar: {
    ask: 'أرسل رقم طلب واحد بصيغة AT-1234 من رقم واتساب الذي استخدمته عند الشراء.',
    denied: 'تعذر التحقق من الطلب. تأكد من رقم الطلب واستخدم رقم واتساب المسجل عند الشراء أو تواصل مع الدعم.',
    processing: 'طلبك قيد التجهيز.', shipped: 'تم شحن طلبك.',
    delivered: 'تم تسليم طلبك.', cancelled: 'تم إلغاء طلبك.', tracking: 'رمز التتبع',
  },
};

export function isOrderText(text) {
  return /📦|\bat[- ]?\d|\b(my order|track|tracking|order status|order number|where is (the )?order|ma commande|suivi|suivre|commande|colis)\b|طلبي|تتبع|الطلب|الشحنة/iu.test(text);
}

export async function orderReply(message, phoneId, database) {
  const text = message.body;
  const language = /\p{Script=Arabic}/u.test(text) ? 'ar'
    : /où|\b(commande|colis|suivi|suivre|mon|statut|livraison|bonjour|annuler|retour)\b/iu.test(text) ? 'fr' : 'en';
  const labels = words[language];
  const prefix = '📦 ';
  if (/\b(cancel|change|refund|return|annuler|modifier|retour|remboursement)\b|إلغاء|تغيير|استرداد|إرجاع/iu.test(text)) {
    return prefix + reviewReply(language);
  }
  if (text.match(/\bAT-\d{4,10}\b/gi)?.length !== 1) return prefix + labels.ask;

  const rows = await database('rpc/lookup_whatsapp_order', 'POST', {
    source_id: message.id, phone_id: phoneId,
  });
  const order = rows.length === 1 ? rows[0] : null;
  if (!['processing', 'shipped', 'delivered', 'cancelled'].includes(order?.status)) {
    return prefix + labels.denied;
  }
  const code = order.tracking_code;
  const tracking = order.status === 'shipped' && typeof code === 'string' && /^[A-Z0-9-]{1,40}$/.test(code)
    ? ' ' + labels.tracking + ' ' + code : '';
  return prefix + labels[order.status] + tracking;
}
