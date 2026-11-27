export interface Receipt {
  orderId: string;
  sku: string;
  quantity: number;
  sentAt: number;
}

export function sendReceipt(receipts: Receipt[], receipt: Receipt): void {
  receipts.push(receipt);
}
