export function notificationLabel(kind: string, kk: boolean) {
  const labels: Record<string, [string, string]> = {
    SUBMITTED: ['Заявка получена', 'Өтінім алынды'],
    PAYMENT_CONFIRMED: ['Оплата подтверждена', 'Төлем расталды'],
    ROW_REVIEW: ['Администратор проверил спортсмена', 'Әкімші спортшыны тексерді'],
    ENTRY_ACCEPTED: ['Спортсмен принят', 'Спортшы қабылданды'],
    NEEDS_CHANGES: ['Заявка возвращена на исправление', 'Өтінім түзетуге қайтарылды'],
    CANCELLED: ['Заявка отменена', 'Өтінім тоқтатылды'],
    ADMIN_AMENDED: ['Администратор изменил состав', 'Әкімші құрамды өзгертті'],
    REQUEST_RESOLVED: ['Администратор ответил на обращение', 'Әкімші сұрауға жауап берді'],
    REQUEST_REJECTED: ['Обращение отклонено', 'Сұрау қабылданбады'],
    PAYMENT_REQUESTED: ['Запрошена доплата', 'Қосымша төлем сұралды'],
    RECEIPT_RECEIVED: ['Чек доплаты получен', 'Қосымша төлем түбіртегі алынды'],
    PAYMENT_RECEIPT_RETURNED: ['Уточните чек доплаты', 'Қосымша төлем түбіртегін нақтылаңыз'],
    PAYMENT_REQUEST_CANCELLED: ['Запрос доплаты отменён', 'Қосымша төлем сұрауы тоқтатылды'],
  };
  return labels[kind]?.[kk ? 1 : 0] ?? (kk ? 'Өтінім жаңартылды' : 'Обновление заявки');
}
export function paymentRequestLabel(status: string, kk: boolean) {
  const labels: Record<string, [string, string]> = {
    REQUESTED: ['Ожидает оплаты и чека', 'Төлем мен түбіртек күтілуде'],
    CHECKING: ['Чек на проверке', 'Түбіртек тексерілуде'],
    CONFIRMED: ['Оплата подтверждена', 'Төлем расталды'],
    CANCELLED: ['Запрос отменён — не оплачивайте', 'Сұрау тоқтатылды — төлемеңіз'],
  };
  return labels[status]?.[kk ? 1 : 0] ?? status;
}
