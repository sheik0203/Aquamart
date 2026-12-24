import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDatabase } from "../config/db.js";
import { User } from "../models/User.js";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";
import { seededCategories } from "../services/categoryService.js";

const seafood = [
  [
    "Seer Fish Steaks",
    "Fresh Fish",
    "Firm, meaty steaks with delicate flavour, ideal for grilling or coastal curry.",
    "photo-1510130387422-82bed34b37e9",
    21.9,
    18,
    4.9,
    98,
  ],
  [
    "Indian Pomfret",
    "Fresh Fish",
    "Mild, tender white flesh, cleaned and ready for whole-fish preparation.",
    "photo-1535399831218-d5bd36d1a6b3",
    28.5,
    9,
    4.8,
    94,
  ],
  [
    "Red Snapper",
    "Fresh Fish",
    "Versatile reef fish with subtly sweet, flaky flesh.",
    "photo-1519708227418-c8fd9a32b7a2",
    19.75,
    14,
    4.7,
    88,
  ],
  [
    "King Fish",
    "Fresh Fish",
    "Thick satisfying cuts with a rich flavour and firm texture.",
    "photo-1510130387422-82bed34b37e9",
    24.9,
    11,
    4.8,
    91,
  ],
  [
    "Tiger Prawns",
    "Prawns & Shrimp",
    "Large, succulent tiger prawns with naturally sweet taste.",
    "photo-1565680018434-b513d5e5fd47",
    18.5,
    22,
    4.9,
    99,
  ],
  [
    "White Prawns",
    "Prawns & Shrimp",
    "Tender sweet prawns, peeled and deveined for easy cooking.",
    "photo-1625944525533-473f1a3d54e7",
    14.25,
    3,
    4.6,
    83,
  ],
  [
    "Blue Crab",
    "Crabs",
    "Sweet delicate meat, selected for freshness.",
    "photo-1559737558-2f5a35f4523b",
    16.9,
    7,
    4.7,
    86,
  ],
  [
    "Mud Crab",
    "Crabs",
    "Meaty full-flavoured crab with generous claws.",
    "photo-1559737558-2f5a35f4523b",
    26.75,
    6,
    4.8,
    89,
  ],
  [
    "Cleaned Squid",
    "Squid & Octopus",
    "Mild tender squid cleaned and ready to cook.",
    "photo-1599487488170-d11ec9c172f0",
    12.8,
    15,
    4.6,
    79,
  ],
  [
    "Fresh Cuttlefish",
    "Squid & Octopus",
    "Firm delicate cuttlefish for braises or a quick grill.",
    "photo-1599487488170-d11ec9c172f0",
    13.5,
    8,
    4.5,
    72,
  ],
  [
    "Black Mussels",
    "Shellfish",
    "Plump naturally sweet mussels, carefully cleaned.",
    "photo-1559737558-2f5a35f4523b",
    9.95,
    20,
    4.7,
    81,
  ],
  [
    "Atlantic Salmon",
    "Frozen Seafood",
    "Rich buttery salmon portions frozen to preserve quality.",
    "photo-1519708227418-c8fd9a32b7a2",
    22.5,
    12,
    4.9,
    96,
  ],
];

try {
  await connectDatabase();
  const categoryDocs = await Promise.all(
    seededCategories.map((item) =>
      Category.findOneAndUpdate(
        { name: item.name },
        { $setOnInsert: { ...item, active: true } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ),
    ),
  );
  const categoryByName = new Map(
    categoryDocs.map((item) => [item.name, item._id]),
  );
  for (const [
    name,
    category,
    description,
    photo,
    price,
    stock,
    rating,
    popularity,
  ] of seafood) {
    await Product.findOneAndUpdate(
      { name },
      {
        $setOnInsert: {
          name,
          category: categoryByName.get(category),
          description,
          image: `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=900&q=85`,
          price,
          unit: "kg",
          stock,
          availability: stock > 0,
          rating,
          popularity,
          active: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  const email = process.env.ADMIN_EMAIL?.toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) {
    const passwordHash = await bcrypt.hash(password, 12);
    await User.findOneAndUpdate(
      { email },
      {
        $set: {
          name: process.env.ADMIN_NAME || "AquaMart Admin",
          email,
          phone: process.env.ADMIN_PHONE || "+1 555 014 0100",
          password: passwordHash,
          role: "admin",
          active: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    console.info(`Admin account seeded: ${email}`);
  } else
    console.info(
      "Admin account not seeded; set ADMIN_EMAIL and ADMIN_PASSWORD in server/.env to create one.",
    );
  console.info(
    `Seeded ${categoryDocs.length} categories and ${seafood.length} products.`,
  );
} catch (error) {
  console.error(`Seed failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
