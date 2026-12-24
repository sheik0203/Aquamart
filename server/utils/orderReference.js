import { randomInt } from "node:crypto";

export function createOrderReference() {
  const year = new Date().getFullYear();
  return `AM-${year}-${randomInt(100000, 999999)}`;
}
