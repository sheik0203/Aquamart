const deliveryFee = Number(process.env.DELIVERY_FEE ?? 4.5);
const freeDeliveryThreshold = Number(process.env.FREE_DELIVERY_THRESHOLD ?? 60);

export function calculateTotals(items) {
  const subtotal =
    Math.round(
      items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) *
        100,
    ) / 100;
  const delivery =
    subtotal === 0 || subtotal >= freeDeliveryThreshold ? 0 : deliveryFee;
  return {
    subtotal,
    delivery,
    total: Math.round((subtotal + delivery) * 100) / 100,
  };
}
