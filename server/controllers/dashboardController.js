import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { User } from "../models/User.js";

export async function overview(_req, res) {
  const [
    orderCount,
    productCount,
    customerCount,
    revenueResult,
    pendingCount,
    recentOrders,
    topProducts,
  ] = await Promise.all([
    Order.countDocuments(),
    Product.countDocuments({ active: true }),
    User.countDocuments({ role: "customer", active: true }),
    Order.aggregate([
      { $match: { status: { $ne: "Cancelled" } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Order.countDocuments({ status: { $in: ["Pending", "Confirmed"] } }),
    Order.find()
      .populate("customer", "name email")
      .sort({ createdAt: -1 })
      .limit(8)
      .lean(),
    Order.aggregate([
      { $unwind: "$items" },
      {
        $group: {
          _id: "$items.product",
          name: { $first: "$items.productName" },
          quantity: { $sum: "$items.quantity" },
        },
      },
      { $sort: { quantity: -1 } },
      { $limit: 5 },
    ]),
  ]);
  res.json({
    data: {
      orderCount,
      productCount,
      customerCount,
      orderValue: revenueResult[0]?.total || 0,
      pendingCount,
      recentOrders,
      topProducts,
      notice:
        "Order value is not collected revenue; payment processing is not enabled.",
    },
  });
}
