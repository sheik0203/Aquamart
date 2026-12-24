import { useEffect, useMemo, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Fish,
  Heart,
  LayoutDashboard,
  Leaf,
  LogOut,
  MapPin,
  Menu,
  Minus,
  Package,
  PackageCheck,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Star,
  Truck,
  Users,
  Waves,
  X,
  Trash2,
  Pencil,
  CircleDollarSign,
  Boxes,
  TrendingUp,
  ClipboardList,
  Mail,
  Instagram,
  Facebook,
} from "lucide-react";
import { initialProducts } from "./data";
import { useCart } from "./context/CartContext";
import { useAuth } from "./context/AuthContext";
import {
  adminApi,
  categoryApi,
  orderApi,
  paymentApi,
  productApi,
} from "./services/api";
import {
  checkoutAttemptMatches,
  clearCheckoutAttempt,
  checkoutAttemptStorageKeys,
  loadCheckoutAttempt,
  saveCheckoutAttempt,
} from "./services/checkoutAttemptStorage";
import {
  assertCheckoutIdentity,
  createOrderForCurrentIdentity,
} from "./services/checkoutIdentity";

const currency = (amount) => `₹${Number(amount || 0).toFixed(2)}`;
function checkoutDiagnostic(stage, details = {}) {
  if (import.meta.env.DEV) {
    console.info("[AquaMart checkout diagnostic]", { stage, ...details });
  }
}

function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(
      'script[data-aquamart-razorpay="true"]',
    );
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Secure checkout could not be loaded.")),
        { once: true },
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.aquamartRazorpay = "true";
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error("Secure checkout could not be loaded."));
    document.body.appendChild(script);
  });
}
async function checkoutFingerprint(items, deliveryAddress) {
  const encoded = new TextEncoder().encode(
    JSON.stringify({ items, deliveryAddress }),
  );
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
const dateLabel = (value) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
const statuses = [
  "Pending",
  "Confirmed",
  "Processing",
  "Shipped",
  "Delivered",
  "Cancelled",
];
const statusTransitions = {
  Pending: ["Confirmed", "Cancelled"],
  Confirmed: ["Processing", "Cancelled"],
  Processing: ["Shipped", "Cancelled"],
  Shipped: ["Delivered"],
  Delivered: [],
  Cancelled: [],
};

const fromApiProduct = (product) => ({
  ...product,
  id: product._id || product.id,
  category:
    typeof product.category === "object"
      ? product.category?.name
      : product.category,
  availability: product.availability ?? product.stock > 0,
});
const fromApiOrder = (order) => {
  const address = order.deliveryAddress || {};
  return {
    ...order,
    id: order.reference || order.id,
    date: order.createdAt || order.date,
    customer:
      typeof order.customer === "object"
        ? order.customer.name
        : address.name || "Customer",
    email:
      typeof order.customer === "object" ? order.customer.email : address.email,
    phone: address.phone,
    address: address.street || order.address,
    city: address.city || order.city,
    postal: address.postalCode || order.postal,
    instructions: address.instructions || order.instructions,
    delivery: order.deliveryFee ?? order.delivery,
    paymentStatus: order.paymentStatus || "unpaid",
    payment: order.payment || null,
    items: (order.items || []).map((item) => ({
      ...item,
      productId: item.product?._id || item.product || item.productId,
      name: item.productName || item.name,
      image: item.image || item.product?.image,
      price: item.unitPrice ?? item.price,
    })),
  };
};

function useCatalog(user) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    const inventoryChanged = () => setReloadKey((key) => key + 1);
    window.addEventListener("aquamart:inventory-changed", inventoryChanged);
    setLoading(true);
    setError("");
    productApi
      .list(user?.role === "admin" ? { includeInactive: true } : {})
      .then(({ data }) => {
        if (active && Array.isArray(data)) {
          const normalized = data.map(fromApiProduct);
          setProducts(normalized);
          window.dispatchEvent(
            new CustomEvent("aquamart:catalog-sync", { detail: normalized }),
          );
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.removeEventListener(
        "aquamart:inventory-changed",
        inventoryChanged,
      );
    };
  }, [user?.id, user?.role, reloadKey]);
  return [
    products,
    setProducts,
    { loading, error, retry: () => setReloadKey((key) => key + 1) },
  ];
}
function useCategories() {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    categoryApi
      .list()
      .then((items) => {
        if (active && Array.isArray(items)) setCategories(items);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);
  return [
    categories,
    { loading, error, retry: () => setReloadKey((key) => key + 1) },
  ];
}
function useOrders(user) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(Boolean(user));
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    if (!user) {
      setOrders([]);
      setLoading(false);
      setError("");
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError("");
    const fetchOrders = async () => {
      const collected = [];
      let page = 1;
      let pages = 1;
      do {
        const params = { page, limit: 100 };
        const response =
          user.role === "admin"
            ? await orderApi.adminList(params)
            : await orderApi.mine(params);
        if (Array.isArray(response.data)) collected.push(...response.data);
        pages = Math.max(1, response.pagination?.pages || 1);
        page += 1;
      } while (page <= pages && active);
      if (active) setOrders(collected.map(fromApiOrder));
    };
    fetchOrders()
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.role, reloadKey]);
  return [
    orders,
    setOrders,
    { loading, error, reload: () => setReloadKey((key) => key + 1) },
  ];
}
function Image({ src, alt, className = "" }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`image-wrap ${className}`}>
      {!broken ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        <div className="image-fallback" aria-label={alt}>
          <Fish size={34} />
          <span>Fresh from the sea</span>
        </div>
      )}
    </div>
  );
}
function Header() {
  const { itemCount } = useCart();
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const submitSearch = (event) => {
    event.preventDefault();
    navigate(`/shop?q=${encodeURIComponent(query)}`);
    setMenuOpen(false);
  };
  return (
    <>
      <div className="announcement">
        <span>
          <Waves size={14} /> Fresh catches, delivered with care
        </span>
        <span className="announcement-right">
          Free delivery on orders over ₹60 <ArrowRight size={14} />
        </span>
      </div>
      <header className="site-header">
        <Link className="brand" to="/" aria-label="AquaMart home">
          <span className="tectra-logo-panel" aria-label="Tectra Technologies">
            <img
              className="tectra-logo"
              src="/assets/tectra-logo-footer.webp"
              alt="Tectra Technologies"
            />
          </span>
          <span>
            Aqua<span>Mart</span>
            <small>THE SEAFOOD MARKET</small>
          </span>
        </Link>
        <nav
          className={`main-nav ${menuOpen ? "open" : ""}`}
          aria-label="Main navigation"
        >
          <NavLink to="/" onClick={() => setMenuOpen(false)}>
            Home
          </NavLink>
          <NavLink to="/shop" onClick={() => setMenuOpen(false)}>
            Shop
          </NavLink>
          <a href="/#categories" onClick={() => setMenuOpen(false)}>
            Categories
          </a>
          <a href="/#story" onClick={() => setMenuOpen(false)}>
            Our story
          </a>
          <a href="/#contact" onClick={() => setMenuOpen(false)}>
            Contact
          </a>
          <form className="mobile-search" onSubmit={submitSearch}>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search seafood"
              aria-label="Search products"
            />
            <button aria-label="Submit search">
              <Search size={18} />
            </button>
          </form>
        </nav>
        <div className="header-actions">
          <form className="header-search" onSubmit={submitSearch}>
            <Search size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search seafood..."
              aria-label="Search products"
            />
          </form>
          <Link
            className="cart-link"
            to="/cart"
            aria-label={`Cart with ${itemCount} items`}
          >
            <ShoppingBag size={20} />
            <span className="cart-count">{itemCount}</span>
          </Link>
          <Link
            className="account-link"
            to="/login"
            aria-label={user ? `Account: ${user.name}` : "Sign in or register"}
          >
            <Users size={18} />
            <span>{user ? user.name.split(" ")[0] : "Account"}</span>
          </Link>
          <button
            className="menu-button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
          >
            {menuOpen ? <X /> : <Menu />}
          </button>
        </div>
      </header>
    </>
  );
}
function Footer() {
  return (
    <footer className="footer" id="contact">
      <div className="footer-main">
        <div className="footer-brand">
          <Link className="brand brand-light" to="/">
            <span className="brand-mark">
              <Waves size={22} />
            </span>
            <span>
              Aqua<span>Mart</span>
              <small>THE SEAFOOD MARKET</small>
            </span>
          </Link>
          <p>
            Good seafood makes good days. We bring carefully sourced,
            beautifully fresh catches straight to your kitchen.
          </p>
          <div className="socials">
            <a href="https://instagram.com" aria-label="Instagram">
              <Instagram size={17} />
            </a>
            <a href="https://facebook.com" aria-label="Facebook">
              <Facebook size={17} />
            </a>
          </div>
        </div>
        <div>
          <h4>Explore</h4>
          <Link to="/shop">Shop all seafood</Link>
          <a href="/#categories">Our categories</a>
          <a href="/#story">Our story</a>
          <Link to="/my-orders">Order history</Link>
        </div>
        <div>
          <h4>Need a hand?</h4>
          <a href="mailto:hello@aquamart.example">
            <Mail size={15} /> hello@aquamart.example
          </a>
          <a href="tel:+15550140100">
            <Phone size={15} /> +1 (555) 014-0100
          </a>
          <span>
            <Clock3 size={15} /> Mon–Sat, 8am–6pm
          </span>
        </div>
        <div className="footer-note">
          <span className="footer-icon">
            <PackageCheck size={22} />
          </span>
          <h4>Freshness, guaranteed.</h4>
          <p>Thoughtfully packed and delivered cold, right to your door.</p>
          <span className="demo-note">Frontend demonstration</span>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© 2026 AquaMart Seafood Market</span>
        <span>Fresh from the Ocean, Straight to Your Door.</span>
        <a
          className="tectra-footer-brand"
          href="https://www.tectratechnologies.com/"
          target="_blank"
          rel="noreferrer"
          aria-label="Technology by Tectra Technologies"
        >
          <span>Technology by</span>
          <img
            src="/assets/tectra-logo-footer.webp"
            alt="Tectra Technologies"
          />
        </a>
        <Link to="/admin">
          Admin preview <ArrowUpRight size={13} />
        </Link>
      </div>
    </footer>
  );
}
function PageShell({ children, compact = false }) {
  return (
    <main className={compact ? "page-main compact" : "page-main"}>
      {children}
    </main>
  );
}
function Breadcrumb({ items }) {
  return (
    <div className="breadcrumbs">
      <Link to="/">Home</Link>
      {items.map((item, i) => (
        <span key={`${item.label}-${i}`}>
          <ChevronRight size={13} />
          {item.to ? (
            <Link to={item.to}>{item.label}</Link>
          ) : (
            <span>{item.label}</span>
          )}
        </span>
      ))}
    </div>
  );
}
function ProductCard({ product, index = 0 }) {
  const { add, ready } = useCart();
  const [added, setAdded] = useState(false);
  const addProduct = () => {
    add(product);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1500);
  };
  return (
    <article className="product-card" style={{ "--card-order": index }}>
      <div className="product-photo">
        <Link
          to={`/product/${product.id}`}
          className="product-image-link"
          aria-label={`View ${product.name}`}
        >
          <Image src={product.image} alt={product.name} />
        </Link>
        {product.badge && (
          <span className="product-badge">{product.badge}</span>
        )}
        <button
          className="save-product"
          aria-label={`Save ${product.name}`}
          onClick={(e) => {
            e.preventDefault();
            e.currentTarget.classList.toggle("saved");
          }}
        >
          <Heart size={17} />
        </button>
      </div>
      <div className="product-info">
        <div className="product-meta">
          <span>{product.category}</span>
          <span className="rating">
            <Star size={13} fill="currentColor" /> {product.rating}
          </span>
        </div>
        <Link className="product-name" to={`/product/${product.id}`}>
          {product.name}
        </Link>
        <div className="product-bottom">
          <div>
            <strong>{currency(product.price)}</strong>
            <span> / {product.unit}</span>
          </div>
          <button
            className={`add-round ${added ? "added" : ""}`}
            aria-label={`Add ${product.name} to cart`}
            onClick={addProduct}
            disabled={!ready || !product.stock || product.active === false}
          >
            {added ? <Check size={17} /> : <Plus size={18} />}
          </button>
        </div>
        <div className={`stock-line ${product.stock < 5 ? "low-stock" : ""}`}>
          {product.stock > 0
            ? `${product.stock < 5 ? "Only " : ""}${product.stock} available`
            : "Out of stock"}
        </div>
      </div>
    </article>
  );
}
function SectionHeading({ eyebrow, title, text, action, to = "/shop" }) {
  return (
    <div className="section-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h2>{title}</h2>
        {text && <p>{text}</p>}
      </div>
      {action && (
        <Link className="text-link" to={to}>
          {action}
          <ArrowRight size={16} />
        </Link>
      )}
    </div>
  );
}
function Home({ products, categories, catalogState, categoryState }) {
  const best = products
    .filter((p) => p.stock > 0 && p.active !== false)
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 4);
  const featured = products
    .filter((p) => p.stock > 0 && p.active !== false)
    .slice(0, 4);
  const categoryPresentation = {
    "Fresh Fish": ["photo-1519708227418-c8fd9a32b7a2", "The daily catch"],
    "Prawns & Shrimp": [
      "photo-1565680018434-b513d5e5fd47",
      "Sweet & succulent",
    ],
    Crabs: ["photo-1559737558-2f5a35f4523b", "A little indulgence"],
    "Squid & Octopus": ["photo-1599487488170-d11ec9c172f0", "Ocean favourites"],
    Shellfish: ["photo-1559737558-2f5a35f4523b", "From the tide"],
    "Frozen Seafood": [
      "photo-1519708227418-c8fd9a32b7a2",
      "Goodness, preserved",
    ],
  };
  return (
    <>
      <section className="hero">
        <div className="hero-image" />
        <div className="hero-content">
          <span className="hero-kicker">
            <span className="live-dot" /> TODAY'S CATCH IS IN
          </span>
          <h1>
            Fresh from the ocean.
            <br />
            <em>Straight to your door.</em>
          </h1>
          <p>
            Beautifully fresh seafood, responsibly sourced and delivered cold.
            Make tonight taste like the coast.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" to="/shop">
              Shop the catch <ArrowRight size={17} />
            </Link>
            <a className="button button-ghost" href="#categories">
              Explore categories
            </a>
          </div>
          <div className="hero-proof">
            <span>
              <CheckCircle2 size={16} /> Freshness guaranteed
            </span>
            <span>
              <Truck size={16} /> Cold-chain delivery
            </span>
          </div>
        </div>
        <div className="hero-side-note">
          <span>01 / 06</span>
          <i /> Wild-caught selection
        </div>
      </section>
      <div className="promise-strip">
        <div>
          <span className="promise-icon">
            <Fish />
          </span>
          <span>
            <b>Fresh, never fussy</b>
            <small>Prepared with care daily</small>
          </span>
        </div>
        <div>
          <span className="promise-icon">
            <PackageCheck />
          </span>
          <span>
            <b>Packed to stay cold</b>
            <small>From our hands to yours</small>
          </span>
        </div>
        <div>
          <span className="promise-icon">
            <MapPin />
          </span>
          <span>
            <b>Local delivery</b>
            <small>At your door, right on time</small>
          </span>
        </div>
        <div>
          <span className="promise-icon">
            <ShieldCheck />
          </span>
          <span>
            <b>Quality you can trust</b>
            <small>Every catch, checked</small>
          </span>
        </div>
      </div>
      <PageShell>
        <section className="section category-section" id="categories">
          <SectionHeading
            eyebrow="A GOOD PLACE TO START"
            title="Shop by the sea"
            text="From a weeknight staple to something worth celebrating."
            action="Browse all seafood"
          />
          <div className="category-grid">
            {categories.map(({ name }, index) => {
              const [image, descriptor] = categoryPresentation[name] || [
                "photo-1519708227418-c8fd9a32b7a2",
                "From the sea",
              ];
              return (
                <Link
                  className="category-card"
                  to={`/shop?category=${encodeURIComponent(name)}`}
                  key={name}
                >
                  <Image
                    src={`https://images.unsplash.com/${image}?auto=format&fit=crop&w=600&q=80`}
                    alt={name}
                  />
                  <span className="category-shade" />
                  <span className="category-number">0{index + 1}</span>
                  <span className="category-copy">
                    <small>{descriptor}</small>
                    <b>{name}</b>
                  </span>
                  <span className="category-arrow">
                    <ArrowUpRight size={17} />
                  </span>
                </Link>
              );
            })}
          </div>
          {categoryState.loading && (
            <p className="catalog-message">Loading seafood categories…</p>
          )}
          {categoryState.error && (
            <div className="catalog-message catalog-error" role="alert">
              Categories could not be loaded: {categoryState.error}{" "}
              <button className="text-link" onClick={categoryState.retry}>
                Try again
              </button>
            </div>
          )}
          {!categoryState.loading &&
            !categoryState.error &&
            !categories.length && (
              <p className="catalog-message">
                No seafood categories are available right now.
              </p>
            )}
        </section>
        <section className="section featured-section">
          <SectionHeading
            eyebrow="FRESH OFF THE BOAT"
            title="A few good picks"
            text="The things our regulars come back for."
            action="Shop all products"
          />
          <div className="product-grid">
            {featured.map((p, i) => (
              <ProductCard key={p.id} product={p} index={i} />
            ))}
          </div>
          {catalogState.loading && (
            <p className="catalog-message">Loading today’s catch…</p>
          )}
          {catalogState.error && (
            <div className="catalog-message catalog-error" role="alert">
              Products could not be loaded: {catalogState.error}{" "}
              <button className="text-link" onClick={catalogState.retry}>
                Try again
              </button>
            </div>
          )}
          {!catalogState.loading && !catalogState.error && !featured.length && (
            <p className="catalog-message">
              No products are available right now.
            </p>
          )}
        </section>
        <section className="story-banner" id="story">
          <Image
            src="https://images.unsplash.com/photo-1535399831218-d5bd36d1a6b3?auto=format&fit=crop&w=1100&q=85"
            alt="Freshly prepared seafood on ice"
          />
          <div className="story-copy">
            <span className="eyebrow">A BETTER KIND OF SEAFOOD SHOP</span>
            <h2>Good seafood should feel simple.</h2>
            <p>
              We work with trusted coastal suppliers, choose each catch for
              quality and get it to you with care. No guesswork. Just seafood
              worth sharing.
            </p>
            <Link className="text-link" to="/shop">
              Get to know the catch <ArrowRight size={16} />
            </Link>
          </div>
          <span className="story-stamp">
            <Waves size={20} /> GOOD FROM
            <br />
            THE SOURCE
          </span>
        </section>
        <section className="section best-section">
          <SectionHeading
            eyebrow="THE CROWD PLEASERS"
            title="Loved by the locals"
            text="Customer favourites, chosen time and time again."
            action="See what's popular"
          />
          <div className="product-grid">
            {best.map((p, i) => (
              <ProductCard key={p.id} product={p} index={i} />
            ))}
          </div>
        </section>
        <section className="offer-banner">
          <div className="offer-icon">
            <PackageCheck size={31} />
          </div>
          <div>
            <span className="eyebrow">A LITTLE SOMETHING EXTRA</span>
            <h2>Free delivery on your first order over ₹60</h2>
            <p>Fresh catch, brought right to your kitchen. No code, no fuss.</p>
          </div>
          <Link to="/shop" className="button button-light">
            Fill your basket <ArrowRight size={16} />
          </Link>
          <div className="offer-wave" />
        </section>
        <section className="section why-section">
          <SectionHeading
            eyebrow="THE AQUAMART PROMISE"
            title="Freshness is our thing."
            text="The details matter when it comes to what lands on your plate."
          />
          <div className="benefit-grid">
            <div className="benefit">
              <span>
                <Leaf />
              </span>
              <h3>Thoughtfully sourced</h3>
              <p>
                We choose trusted suppliers who care for the waters and the
                quality of every catch.
              </p>
            </div>
            <div className="benefit">
              <span>
                <Sparkles />
              </span>
              <h3>Prepared with care</h3>
              <p>
                Handled hygienically and packed fresh, so all you need to do is
                enjoy the cooking.
              </p>
            </div>
            <div className="benefit">
              <span>
                <Truck />
              </span>
              <h3>Delivered cold</h3>
              <p>
                Insulated packaging and a reliable local team keep your seafood
                fresh all the way home.
              </p>
            </div>
            <div className="benefit">
              <span>
                <ShieldCheck />
              </span>
              <h3>Quality, every time</h3>
              <p>
                Every order is checked by our team before it heads out for
                delivery.
              </p>
            </div>
          </div>
        </section>
        <section className="testimonial-section">
          <div className="testimonial-quote">
            <span className="eyebrow">KIND WORDS FROM OUR COMMUNITY</span>
            <div className="stars">★★★★★</div>
            <blockquote>
              “The prawns were incredible, and everything arrived so beautifully
              packed. It's the first place I look for seafood now.”
            </blockquote>
            <div className="reviewer">
              <span className="review-avatar">JM</span>
              <span>
                <b>Jordan M.</b>
                <small>AquaMart customer</small>
              </span>
            </div>
          </div>
          <div className="testimonial-photo">
            <Image
              src="https://images.unsplash.com/photo-1559737558-2f5a35f4523b?auto=format&fit=crop&w=900&q=85"
              alt="A seafood meal shared around the table"
            />
            <span>MADE FOR GOOD MEALS</span>
          </div>
        </section>
        <Newsletter />
      </PageShell>
    </>
  );
}
function Newsletter() {
  const [email, setEmail] = useState("");
  const [subscribed, setSubscribed] = useState(false);
  return (
    <section className="newsletter">
      <div>
        <span className="eyebrow">A NOTE FROM THE COAST</span>
        <h2>Good things come in fresh emails.</h2>
        <p>
          New catches, seasonal favourites and the occasional kitchen
          inspiration.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (email.includes("@")) setSubscribed(true);
        }}
      >
        <label className="sr-only" htmlFor="newsletter-email">
          Email address
        </label>
        <input
          id="newsletter-email"
          type="email"
          required
          placeholder="Your email address"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={subscribed}
        />
        <button className="button button-primary" disabled={subscribed}>
          {subscribed ? (
            <>
              <Check size={16} /> You're on the list
            </>
          ) : (
            <>
              Sign me up <ArrowRight size={16} />
            </>
          )}
        </button>
        <small>
          By subscribing, you agree to receive our occasional updates.
        </small>
      </form>
    </section>
  );
}
function Shop({ products, catalogProducts, categories, categoryState }) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") || "");
  const [category, setCategory] = useState(
    params.get("category") || "All seafood",
  );
  const [maxPrice, setMaxPrice] = useState(50);
  const [sort, setSort] = useState("popular");
  const [results, setResults] = useState(products);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [total, setTotal] = useState(products.length);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    setSearch(params.get("q") || "");
    setCategory(params.get("category") || "All seafood");
  }, [params]);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      productApi
        .list({
          q: search.trim() || undefined,
          category: category === "All seafood" ? undefined : category,
          maxPrice: maxPrice < 50 ? maxPrice : undefined,
          sort,
          page: 1,
          limit: 100,
        })
        .then(({ data, pagination }) => {
          if (!active) return;
          const normalized = Array.isArray(data)
            ? data.map(fromApiProduct)
            : [];
          setResults(normalized);
          setTotal(pagination?.total ?? normalized.length);
        })
        .catch((requestError) => {
          if (active) setError(requestError.message);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, category, maxPrice, sort, reloadKey]);
  const updateCategory = (value) => {
    setCategory(value);
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      value === "All seafood"
        ? next.delete("category")
        : next.set("category", value);
      return next;
    });
  };
  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Shop" }]} />
      <div className="shop-heading">
        <div>
          <span className="eyebrow">THE AQUAMART COUNTER</span>
          <h1>Seafood worth slowing down for.</h1>
          <p>
            Good catches, thoughtfully sourced and prepared fresh for your
            table.
          </p>
        </div>
        <span className="shop-count">
          {loading ? "Finding today’s catch…" : `${total} fresh finds`}
        </span>
      </div>
      <div className="shop-toolbar">
        <div className="shop-search">
          <Search size={18} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="What are you in the mood for?"
            aria-label="Search products"
          />
          <SlidersHorizontal size={17} />
        </div>
        <label className="sort-label">
          Sort by{" "}
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="popular">Most popular</option>
            <option value="newest">Newest arrivals</option>
            <option value="low">Price: low to high</option>
            <option value="high">Price: high to low</option>
          </select>
          <ChevronDown size={15} />
        </label>
      </div>
      <div className="shop-layout">
        <aside className="filters">
          <div className="filter-title">
            <h3>Refine your catch</h3>
            <SlidersHorizontal size={17} />
          </div>
          <div className="filter-group">
            <h4>Category</h4>
            {["All seafood", ...categories.map((item) => item.name)].map(
              (value) => (
                <button
                  key={value}
                  className={`category-filter ${category === value ? "selected" : ""}`}
                  onClick={() => updateCategory(value)}
                >
                  <span className="filter-radio" />
                  {value}
                  <span className="filter-count">
                    {value === "All seafood"
                      ? catalogProducts.filter(
                          (p) => p.stock > 0 && p.active !== false,
                        ).length
                      : catalogProducts.filter(
                          (p) =>
                            p.category === value &&
                            p.stock > 0 &&
                            p.active !== false,
                        ).length}
                  </span>
                </button>
              ),
            )}
            {categoryState.loading && (
              <p className="catalog-message">Loading categories…</p>
            )}
            {categoryState.error && (
              <div className="catalog-message catalog-error" role="alert">
                Categories unavailable: {categoryState.error}{" "}
                <button className="text-link" onClick={categoryState.retry}>
                  Try again
                </button>
              </div>
            )}
          </div>
          <div className="filter-group price-filter">
            <h4>Price per kg</h4>
            <input
              type="range"
              min="5"
              max="50"
              step="1"
              value={maxPrice}
              onChange={(e) => setMaxPrice(Number(e.target.value))}
            />
            <div>
              <span>₹5</span>
              <b>Up to ₹{maxPrice}</b>
              <span>₹50+</span>
            </div>
          </div>
          <div className="filter-promise">
            <ShieldCheck size={20} />
            <span>
              <b>Good catch guarantee</b>
              <small>Every order checked by our team.</small>
            </span>
          </div>
        </aside>
        <div className="shop-results">
          <div className="results-top">
            <span>
              Showing <b>{loading ? "…" : results.length}</b> products
              {category !== "All seafood" && (
                <>
                  {" "}
                  in <b>{category}</b>
                </>
              )}
            </span>
            {category !== "All seafood" && (
              <button onClick={() => updateCategory("All seafood")}>
                Clear filters <X size={13} />
              </button>
            )}
          </div>
          {error ? (
            <div className="empty-state catalog-error" role="alert">
              <span className="empty-icon">
                <Fish size={29} />
              </span>
              <h2>We couldn’t load the catalog</h2>
              <p>{error}</p>
              <button
                className="button button-primary"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <div className="empty-state" role="status" aria-live="polite">
              <span className="loading-spinner" />
              <h2>Finding your fresh catch</h2>
              <p>Searching the live catalog…</p>
            </div>
          ) : results.length ? (
            <div className="product-grid shop-product-grid">
              {results.map((p, i) => (
                <ProductCard key={p.id} product={p} index={i} />
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-icon">
                <Fish size={29} />
              </span>
              <h2>No catches found</h2>
              <p>
                Try another search or broaden your filters. There are plenty
                more good things in the sea.
              </p>
              <button
                className="button button-primary"
                onClick={() => {
                  setSearch("");
                  setMaxPrice(50);
                  updateCategory("All seafood");
                  setSort("popular");
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
function ProductDetails({ products }) {
  const { id } = useParams();
  const localProduct = products.find((p) => p.id === id);
  const [apiProduct, setApiProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setApiProduct(null);
    setLoading(true);
    setError("");
    productApi
      .get(id)
      .then((item) => {
        if (active) setApiProduct(fromApiProduct(item));
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);
  const product = apiProduct || (!loading ? localProduct : null);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const { add, ready } = useCart();
  if (!product)
    return (
      <PageShell>
        <div className="not-found">
          <span className="empty-icon">
            {loading ? (
              <span className="loading-spinner" />
            ) : (
              <Fish size={28} />
            )}
          </span>
          <h1>
            {loading
              ? "Loading this catch…"
              : error
                ? "We couldn’t load this catch."
                : "We couldn't find that catch."}
          </h1>
          <p>
            {loading
              ? "Fetching the latest product details."
              : error ||
                "It may have sailed away. Have a look at what's fresh today."}
          </p>
          {!loading && (
            <Link className="button button-primary" to="/shop">
              Back to the shop <ArrowRight size={16} />
            </Link>
          )}
        </div>
      </PageShell>
    );
  const related = products
    .filter(
      (item) => item.category === product.category && item.id !== product.id,
    )
    .slice(0, 4);
  const handleAdd = () => {
    add(product, quantity);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1600);
  };
  return (
    <PageShell>
      <Breadcrumb
        items={[
          { label: "Shop", to: "/shop" },
          {
            label: product.category,
            to: `/shop?category=${encodeURIComponent(product.category)}`,
          },
          { label: product.name },
        ]}
      />
      {error && (
        <div className="catalog-message catalog-error" role="alert">
          Product details could not be refreshed: {error}
        </div>
      )}
      <div className="product-detail">
        <div className="detail-gallery">
          <Image src={product.image} alt={product.name} />
          <span className="gallery-caption">
            <ShieldCheck size={15} /> Quality checked before dispatch
          </span>
        </div>
        <div className="detail-copy">
          <span className="eyebrow">{product.category.toUpperCase()}</span>
          <h1>{product.name}</h1>
          <div className="detail-rating">
            <span className="rating">
              <Star size={15} fill="currentColor" /> {product.rating}
            </span>
            <span>Highly rated by our seafood lovers</span>
          </div>
          <div className="detail-price">
            {currency(product.price)} <span>/ {product.unit}</span>
          </div>
          <p className="detail-description">{product.description}</p>
          <div
            className={`availability ${product.stock === 0 || product.active === false ? "unavailable" : ""}`}
          >
            <span
              className={
                product.stock > 0 && product.active !== false
                  ? "live-dot"
                  : "stock-dot"
              }
            />
            {product.stock > 0 && product.active !== false
              ? `In stock — ${product.stock} available`
              : "Currently unavailable"}
          </div>
          <div className="detail-divider" />
          <div className="quantity-row">
            <span>
              Quantity <small>(kg)</small>
            </span>
            <div className="quantity-control">
              <button
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
              >
                <Minus size={15} />
              </button>
              <span>{quantity}</span>
              <button
                onClick={() =>
                  setQuantity((q) => Math.min(product.stock, q + 1))
                }
                aria-label="Increase quantity"
              >
                <Plus size={15} />
              </button>
            </div>
          </div>
          <button
            className="button button-primary detail-add"
            onClick={handleAdd}
            disabled={!ready || !product.stock || product.active === false}
          >
            {added ? (
              <>
                <Check size={18} /> Added to your basket
              </>
            ) : (
              <>
                <ShoppingBag size={18} /> Add to basket —{" "}
                {currency(product.price * quantity)}
              </>
            )}
          </button>
          <div className="detail-promises">
            <span>
              <Truck size={16} /> Cold-chain delivery
            </span>
            <span>
              <PackageCheck size={16} /> Packed with care
            </span>
          </div>
        </div>
      </div>
      <section className="section related-section">
        <SectionHeading
          eyebrow="A LITTLE MORE FROM THE SEA"
          title="You might also like"
          action="Shop all"
        />
        <div className="product-grid">
          {related.length
            ? related.map((p, i) => (
                <ProductCard key={p.id} product={p} index={i} />
              ))
            : products
                .filter((p) => p.id !== product.id)
                .slice(0, 4)
                .map((p, i) => (
                  <ProductCard key={p.id} product={p} index={i} />
                ))}
        </div>
      </section>
    </PageShell>
  );
}
function CartPage() {
  const {
    items,
    setQuantity,
    remove,
    acceptPriceChange,
    subtotal,
    delivery,
    total,
    ready,
  } = useCart();
  const { identityStatus, restoreError, retryRestore } = useAuth();
  const unavailableCount = items.filter(
    (item) =>
      item.active === false ||
      item.availability === false ||
      item.stock < 1 ||
      item.quantity > item.stock,
  ).length;
  const changedPriceCount = items.filter(
    (item) => item.previousPrice !== null && item.previousPrice !== undefined,
  ).length;
  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Your basket" }]} />
      <div className="page-title-row">
        <div>
          <span className="eyebrow">YOUR GOOD CATCHES</span>
          <h1>
            Your basket
            <span className="title-count">
              {items.reduce((n, item) => n + item.quantity, 0)}
            </span>
          </h1>
        </div>
        <Link className="text-link" to="/shop">
          <ArrowLeft size={16} /> Keep browsing
        </Link>
      </div>
      {!ready ? (
        identityStatus === "error" ? (
          <div className="empty-state catalog-error" role="alert">
            <h2>Account status could not be verified.</h2>
            <p>{restoreError}</p>
            <button className="button button-outline" onClick={() => void retryRestore()}>
              Retry account check
            </button>
          </div>
        ) : (
          <div className="empty-state auth-loading" role="status">
            <span className="loading-spinner" />
            <h2>Loading your basket…</h2>
          </div>
        )
      ) : items.length === 0 ? (
        <div className="empty-state cart-empty">
          <span className="empty-icon">
            <ShoppingBag size={28} />
          </span>
          <h2>Your basket is taking a breather.</h2>
          <p>
            There are fresh catches waiting at the counter. Find something
            delicious.
          </p>
          <Link className="button button-primary" to="/shop">
            Explore the seafood <ArrowRight size={16} />
          </Link>
        </div>
      ) : (
        <div className="cart-layout">
          <section className="cart-items">
            <div className="cart-table-head">
              <span>Item</span>
              <span>Price</span>
              <span>Quantity</span>
              <span>Total</span>
            </div>
            {items.map((item) => (
              <article className="cart-row" key={item.id}>
                <Link to={`/product/${item.id}`} className="cart-product">
                  <Image src={item.image} alt={item.name} />
                  <span>
                    <b>{item.name}</b>
                    <small>
                      {item.category} · per {item.unit}
                    </small>
                  </span>
                </Link>
                <b className="cart-price">{currency(item.price)}</b>
                <div className="quantity-control">
                  <button
                    onClick={() => setQuantity(item.id, item.quantity - 1)}
                    aria-label={`Decrease ${item.name}`}
                  >
                    <Minus size={14} />
                  </button>
                  <span>{item.quantity}</span>
                  <button
                    onClick={() => setQuantity(item.id, item.quantity + 1)}
                    aria-label={`Increase ${item.name}`}
                    disabled={item.quantity >= item.stock}
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <div className="cart-item-total">
                  <b>{currency(item.price * item.quantity)}</b>
                  <button
                    className="remove-item"
                    onClick={() => remove(item.id)}
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {(item.active === false ||
                  item.availability === false ||
                  item.stock < 1 ||
                  item.quantity > item.stock) && (
                  <p className="cart-validation-warning" role="alert">
                    {item.stock < 1 ||
                    item.active === false ||
                    item.availability === false
                      ? "This product is currently unavailable. Remove it to continue."
                      : `Only ${item.stock} available. Reduce the quantity to continue.`}
                  </p>
                )}
                {item.previousPrice !== null &&
                  item.previousPrice !== undefined && (
                    <p className="cart-validation-warning" role="status">
                      Price updated from {currency(item.previousPrice)} to{" "}
                      {currency(item.price)}. Please review before checkout.
                      <button onClick={() => acceptPriceChange(item.id)}>
                        Accept updated price
                      </button>
                    </p>
                  )}
              </article>
            ))}
            <div className="delivery-callout">
              <Truck size={19} />
              <span>
                {subtotal >= 60
                  ? "Lovely — your delivery is on us."
                  : `You're ${currency(60 - subtotal)} away from free delivery.`}
              </span>
              <Link to="/shop">
                Add a little more <ArrowRight size={14} />
              </Link>
            </div>
          </section>
          <aside className="order-summary">
            <h2>Order summary</h2>
            <div className="summary-line">
              <span>Subtotal</span>
              <b>{currency(subtotal)}</b>
            </div>
            <div className="summary-line">
              <span>Delivery</span>
              <b>{delivery ? currency(delivery) : "On us"}</b>
            </div>
            <div className="summary-rule" />
            <div className="summary-line summary-total">
              <span>Total</span>
              <b>{currency(total)}</b>
            </div>
            <small className="tax-note">
              Estimated total; the server verifies prices, delivery fee and
              stock.
            </small>
            {unavailableCount || changedPriceCount ? (
              <span
                className="button button-primary checkout-button is-disabled"
                aria-disabled="true"
              >
                Review basket to continue
              </span>
            ) : (
              <Link
                className="button button-primary checkout-button"
                to="/checkout"
              >
                Continue to checkout <ArrowRight size={16} />
              </Link>
            )}
            <div className="demo-payment">
              <ShieldCheck size={15} /> Prices and stock are verified on the
              server. No payment is processed.
            </div>
          </aside>
        </div>
      )}
    </PageShell>
  );
}
export function Checkout({ onCreateOrder }) {
  const cart = useCart();
  const {
    user,
    loading: authLoading,
    identityStatus,
    restoreError,
    retryRestore,
    isCurrentUser,
  } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState("");
  const cartSignature = JSON.stringify(
    cart.items.map(({ id, quantity }) => ({ id, quantity })),
  );
  useEffect(() => {
    if (authLoading || !cart.ready || !user || user.role !== "customer" || !cart.items.length) {
      setQuote(null);
      setQuoteError("");
      return undefined;
    }
    let active = true;
    setQuote(null);
    setQuoteError("");
    orderApi
      .quote(
        cart.items.map(({ id, quantity }) => ({ productId: id, quantity })),
      )
      .then((result) => {
        if (!active) return;
        setQuote(result);
        const freshProducts = result.items.map((item) => ({
          id: item.productId,
          name: item.productName,
          image: item.image,
          price: item.unitPrice,
          unit: item.unit,
          stock: item.stock,
          active: true,
          availability: true,
        }));
        window.dispatchEvent(
          new CustomEvent("aquamart:catalog-sync", {
            detail: freshProducts,
          }),
        );
      })
      .catch((requestError) => {
        if (active) setQuoteError(requestError.message);
      });
    return () => {
      active = false;
    };
  }, [authLoading, cart.ready, cartSignature, user?.id, user?.role]);
  const quoteNeedsReview = Boolean(
    quote &&
    cart.items.some(
      (item) => item.previousPrice !== null && item.previousPrice !== undefined,
    ),
  );
  const paymentButtonDisabled =
    submitting || !quote || Boolean(quoteError) || quoteNeedsReview;
  useEffect(() => {
    checkoutDiagnostic("payment-button-state", {
      disabled: paymentButtonDisabled,
      identityStatus,
      authLoading,
      cartReady: cart.ready,
      cartHasItems: cart.items.length > 0,
      hasAuthenticatedUser: Boolean(user?.id),
      quoteReady: Boolean(quote),
      quoteFailed: Boolean(quoteError),
      priceReviewRequired: quoteNeedsReview,
      submitting,
    });
  }, [
    authLoading,
    cart.items.length,
    cart.ready,
    identityStatus,
    paymentButtonDisabled,
    quote,
    quoteError,
    quoteNeedsReview,
    submitting,
    user?.id,
  ]);
  if (authLoading || !cart.ready)
    return (
      <PageShell>
        {identityStatus === "error" ? (
          <div className="empty-state catalog-error" role="alert">
            <h2>Account status could not be verified.</h2>
            <p>{restoreError}</p>
            <button className="button button-outline" onClick={() => void retryRestore()}>
              Retry account check
            </button>
          </div>
        ) : (
          <div className="empty-state auth-loading" role="status">
            <span className="loading-spinner" />
            <h2>Checking your account and basket…</h2>
          </div>
        )}
      </PageShell>
    );
  if (!cart.items.length)
    return (
      <PageShell>
        <div className="empty-state cart-empty">
          <span className="empty-icon">
            <ShoppingBag size={28} />
          </span>
          <h2>Your basket is empty.</h2>
          <p>Add something delicious before checking out.</p>
          <Link to="/shop" className="button button-primary">
            Go to the shop
          </Link>
        </div>
      </PageShell>
    );
  if (!user)
    return (
      <PageShell>
        <Breadcrumb
          items={[{ label: "Basket", to: "/cart" }, { label: "Checkout" }]}
        />
        <div className="empty-state cart-empty">
          <span className="empty-icon">
            <ShieldCheck size={28} />
          </span>
          <h2>Sign in to place your order.</h2>
          <p>
            Customer orders are linked to an account so you can safely see only
            your own order history.
          </p>
          <Link
            to="/login?return=%2Fcheckout"
            className="button button-primary"
          >
            Sign in or create an account <ArrowRight size={16} />
          </Link>
        </div>
      </PageShell>
    );
  if (user.role !== "customer")
    return (
      <PageShell>
        <div className="empty-state">
          <span className="empty-icon">
            <ShieldCheck size={28} />
          </span>
          <h2>A customer account is required to order.</h2>
          <p>Sign out of the admin account and sign in as a customer.</p>
        </div>
      </PageShell>
    );
  const submit = async (event) => {
    event.preventDefault();
    checkoutDiagnostic("form-submit-handler-entry");
    checkoutDiagnostic("auth-cart-readiness", {
      identityStatus,
      authLoading,
      cartReady: cart.ready,
      hasAuthenticatedUser: Boolean(user?.id),
      cartHasItems: cart.items.length > 0,
    });
    if (!cart.ready || authLoading || !user?.id) {
      checkoutDiagnostic("early-return", {
        reason: "auth-or-cart-not-ready",
        identityStatus,
        authLoading,
        cartReady: cart.ready,
        hasAuthenticatedUser: Boolean(user?.id),
      });
      setError("Your account and basket are still loading. Please try again.");
      return;
    }
    const checkoutUserId = String(user.id);
    const checkoutCartRevision = cart.revision;
    const checkoutCartScope = cart.scopeKey;
    let flowStage = "initial-identity-check";
    const assertCurrentCheckoutUser = (stage) => {
      try {
        assertCheckoutIdentity(checkoutUserId, isCurrentUser);
      } catch (identityError) {
        checkoutDiagnostic("guard-failed", {
          guard: "identity",
          stage,
          reason: identityError.code || "identity-mismatch",
        });
        throw identityError;
      }
    };
    const assertCurrentCheckoutCart = (stage) => {
      if (!cart.isCurrentRevision(checkoutCartRevision, checkoutCartScope)) {
        checkoutDiagnostic("guard-failed", {
          guard: "cart-revision",
          stage,
        });
        throw new Error(
          "Your basket changed during checkout. Please restart checkout.",
        );
      }
    };
    try {
      assertCurrentCheckoutUser("submit-entry");
    } catch (identityError) {
      checkoutDiagnostic("early-return", {
        reason: "authenticated-identity-mismatch",
        errorName: identityError.name,
      });
      setError(identityError.message);
      return;
    }
    if (!quote || quoteError || quoteNeedsReview) {
      checkoutDiagnostic("early-return", {
        reason: "quote-not-ready-or-needs-review",
        quoteReady: Boolean(quote),
        quoteFailed: Boolean(quoteError),
        priceReviewRequired: quoteNeedsReview,
      });
      setError(
        quoteNeedsReview
          ? "A product price changed. Review and accept the updated price in your basket before placing the order."
          : quoteError ||
              "Your server-verified order summary is still loading.",
      );
      return;
    }
    const attemptKeys = checkoutAttemptStorageKeys(checkoutUserId);
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    if (!/^[+\d()\s-]{7,}$/.test(values.phone)) {
      checkoutDiagnostic("early-return", { reason: "phone-validation-failed" });
      setError("Please enter a valid phone number.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const deliveryAddress = {
        name: values.name.trim(),
        phone: values.phone.trim(),
        email: values.email.trim(),
        street: values.address.trim(),
        city: values.city.trim(),
        postalCode: values.postal.trim(),
        instructions: values.instructions.trim(),
      };
      const orderItems = cart.items.map(({ id, quantity }) => ({
        productId: id,
        quantity,
      }));
      flowStage = "checkout-fingerprint";
      const attemptSignature = await checkoutFingerprint(
        orderItems,
        deliveryAddress,
      );
      assertCurrentCheckoutUser("after-checkout-fingerprint");
      flowStage = "checkout-attempt-load";
      checkoutDiagnostic("checkout-attempt-recovery-start");
      const attempt = await loadCheckoutAttempt(
        sessionStorage,
        checkoutUserId,
        attemptSignature,
        (orderId) => paymentApi.status(orderId),
      );
      assertCurrentCheckoutUser("after-checkout-attempt-load");
      assertCurrentCheckoutCart("after-checkout-attempt-load");
      const attemptMatches = checkoutAttemptMatches(
        attempt,
        attemptSignature,
        checkoutCartRevision,
      );
      checkoutDiagnostic("checkout-attempt-recovery-result", {
        attemptPresent: Boolean(attempt),
        attemptMatches,
        hasInternalOrderId: Boolean(attempt?.internalOrderId),
        signatureMatches: attempt?.signature === attemptSignature,
        revisionMatches:
          attempt?.cartRevision === String(checkoutCartRevision),
      });
      let idempotencyKey = attemptMatches ? attempt.idempotencyKey : null;
      let internalOrderId = attemptMatches ? attempt.internalOrderId : null;
      if (!attemptMatches) {
        if (attempt) clearCheckoutAttempt(sessionStorage, attemptKeys);
        idempotencyKey = crypto.randomUUID();
        internalOrderId = null;
        saveCheckoutAttempt(sessionStorage, attemptKeys, {
          idempotencyKey,
          signature: attemptSignature,
          cartRevision: checkoutCartRevision,
        });
      }
      checkoutDiagnostic("checkout-attempt-branch", {
        reusingAttempt: Boolean(internalOrderId && attemptMatches),
        hasInternalOrderId: Boolean(internalOrderId),
        attemptMatches,
      });
      if (internalOrderId && attemptMatches) {
        flowStage = "existing-attempt-payment-status";
        const status =
          attempt?.verifiedStatus || (await paymentApi.status(internalOrderId));
        assertCurrentCheckoutUser("after-existing-attempt-status");
        assertCurrentCheckoutCart("after-existing-attempt-status");
        if (status.paymentStatus === "PAID") {
          checkoutDiagnostic("existing-attempt-confirmed-paid");
          flowStage = "existing-paid-order-fetch";
          const paidOrder = fromApiOrder(await orderApi.get(internalOrderId));
          assertCurrentCheckoutUser("after-existing-paid-order-fetch");
          assertCurrentCheckoutCart("after-existing-paid-order-fetch");
          onCreateOrder(paidOrder);
          if (cart.isCurrentRevision(checkoutCartRevision, checkoutCartScope)) {
            checkoutDiagnostic("cart-clear", {
              reason: "current-checkout-attempt-confirmed-paid",
            });
            cart.clear();
          } else {
            checkoutDiagnostic("cart-clear-skipped", {
              reason: "cart-revision-changed",
              source: "existing-paid-attempt",
            });
          }
          clearCheckoutAttempt(sessionStorage, attemptKeys);
          window.dispatchEvent(new CustomEvent("aquamart:inventory-changed"));
          navigate(`/order-success?ref=${encodeURIComponent(paidOrder.id)}`, {
            state: { order: paidOrder },
          });
          checkoutDiagnostic("checkout-recovery-complete", {
            result: "existing-order-already-paid",
          });
          return;
        }
      } else {
        flowStage = "cart-refresh";
        const currentProducts = await cart.refresh();
        assertCurrentCheckoutUser("after-cart-refresh");
        assertCurrentCheckoutCart("after-cart-refresh");
        if (!currentProducts.length) {
          checkoutDiagnostic("early-return", {
            reason: "cart-empty-after-refresh",
          });
          setError("Your basket changed during checkout. Please restart checkout.");
          return;
        }
        const unavailable = currentProducts.find(
          (item) =>
            item.active === false ||
            item.availability === false ||
            item.stock < 1 ||
            item.quantity > item.stock,
        );
        if (unavailable) {
          checkoutDiagnostic("early-return", {
            reason: "product-unavailable-or-insufficient-stock",
          });
          setError(
            unavailable.stock > 0
              ? `Only ${unavailable.stock} ${unavailable.name} available. Update your basket and try again.`
              : `${unavailable.name} is no longer available. Remove it from your basket and try again.`,
          );
          return;
        }
        const changedPrice = currentProducts.find(
          (item) =>
            item.previousPrice !== null && item.previousPrice !== undefined,
        );
        if (changedPrice) {
          checkoutDiagnostic("early-return", {
            reason: "price-change-needs-review",
          });
          setError(
            `${changedPrice.name} changed price. Review the updated price in your basket, accept it if you agree, then continue checkout.`,
          );
          return;
        }
        flowStage = "checkout-order-quote";
        const verifiedQuote = await orderApi.quote(
          currentProducts.map(({ id, quantity }) => ({
            productId: id,
            quantity,
          })),
        );
        assertCurrentCheckoutUser("after-order-quote");
        assertCurrentCheckoutCart("after-order-quote");
        if (
          verifiedQuote.items.some((item) => {
            const current = currentProducts.find(
              (product) => product.id === item.productId,
            );
            return (
              !current ||
              Number(current.price) !== Number(item.unitPrice) ||
              current.quantity > item.stock
            );
          })
        ) {
          checkoutDiagnostic("early-return", {
            reason: "server-quote-does-not-match-cart",
          });
          setError(
            "A product price or stock level changed during checkout. Review your basket and try again.",
          );
          return;
        }
        flowStage = "order-create-request";
        checkoutDiagnostic("immediately-before-post-orders", {
          authenticatedIdentityConfirmed: true,
          cartRevisionCurrent: true,
          hasIdempotencyKey: Boolean(idempotencyKey),
        });
        const placed = await createOrderForCurrentIdentity(
          checkoutUserId,
          isCurrentUser,
          () => orderApi.create(
            { items: orderItems, deliveryAddress },
            idempotencyKey,
            checkoutUserId,
          ),
        );
        assertCurrentCheckoutUser("after-order-create");
        const internalOrder = placed?.data || placed;
        internalOrderId = internalOrder._id;
        saveCheckoutAttempt(sessionStorage, attemptKeys, {
          idempotencyKey,
          signature: attemptSignature,
          internalOrderId,
          cartRevision: checkoutCartRevision,
        });
        assertCurrentCheckoutCart("after-order-create");
      }
      flowStage = "razorpay-sdk-load";
      await loadRazorpayCheckout();
      assertCurrentCheckoutUser("after-sdk-load");
      assertCurrentCheckoutCart("after-sdk-load");
      flowStage = "payment-order-create";
      const gatewayOrder = await paymentApi.createOrder(internalOrderId);
      assertCurrentCheckoutUser("after-payment-order-create");
      assertCurrentCheckoutCart("after-payment-order-create");
      flowStage = "razorpay-checkout-initialize";
      const checkout = new window.Razorpay({
        key: gatewayOrder.keyId,
        order_id: gatewayOrder.razorpayOrderId,
        amount: gatewayOrder.amount,
        currency: gatewayOrder.currency,
        name: "AquaMart",
        description: `Order ${gatewayOrder.internalOrderReference}`,
        image: "/assets/tectra-logo-footer.webp",
        prefill: gatewayOrder.customer,
        notes: { internalOrderReference: gatewayOrder.internalOrderReference },
        theme: { color: "#111111" },
        modal: {
          ondismiss: () => {
            checkoutDiagnostic("razorpay-checkout-dismissed");
            setSubmitting(false);
            setError(
              "Payment was not completed. Your basket is saved; retry checkout to continue.",
            );
          },
        },
        handler: async (response) => {
          flowStage = "payment-verification";
          checkoutDiagnostic("razorpay-payment-handler-entry");
          try {
            setError("");
            const verified = await paymentApi.verify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            assertCurrentCheckoutUser("after-payment-verification");
            if (verified.payment?.status !== "PAID") {
              checkoutDiagnostic("payment-verification-not-paid");
              throw new Error(
                "Payment is not confirmed yet. Please retry verification.",
              );
            }
            const paidOrder = fromApiOrder(verified.order);
            onCreateOrder(paidOrder);
            if (cart.isCurrentRevision(checkoutCartRevision, checkoutCartScope)) {
              checkoutDiagnostic("cart-clear", {
                reason: "current-payment-verified-paid",
              });
              cart.clear();
            } else {
              checkoutDiagnostic("cart-clear-skipped", {
                reason: "cart-revision-changed",
                source: "payment-verification",
              });
            }
            clearCheckoutAttempt(sessionStorage, attemptKeys);
            window.dispatchEvent(new CustomEvent("aquamart:inventory-changed"));
            navigate(`/order-success?ref=${encodeURIComponent(paidOrder.id)}`, {
              state: { order: paidOrder },
            });
          } catch (verificationError) {
            checkoutDiagnostic("payment-verification-error", {
              errorName: verificationError.name,
              status: verificationError.status || null,
            });
            setError(
              `Payment could not be verified yet: ${verificationError.message} Your order and basket are preserved; retry payment status or contact support.`,
            );
          } finally {
            setSubmitting(false);
          }
        },
      });
      checkout.on("payment.failed", (event) => {
        checkoutDiagnostic("razorpay-payment-failed-event");
        const metadata = event?.error?.metadata || {};
        if (metadata.order_id && metadata.payment_id) {
          paymentApi
            .reportFailure({
              razorpay_order_id: metadata.order_id,
              razorpay_payment_id: metadata.payment_id,
            })
            .catch(() => {});
        }
        setSubmitting(false);
        setError(
          "Razorpay reported that payment did not complete. Your basket is saved; you can safely retry.",
        );
      });
      flowStage = "razorpay-checkout-open";
      checkout.open();
    } catch (requestError) {
      checkoutDiagnostic("checkout-flow-error", {
        stage: flowStage,
        errorName: requestError.name,
        status: requestError.status || null,
        reason: requestError.code || null,
      });
      if (
        requestError.status === 409 &&
        /cancelled|expired/i.test(requestError.message)
      ) {
        clearCheckoutAttempt(sessionStorage, attemptKeys);
      }
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <PageShell>
      <Breadcrumb
        items={[{ label: "Basket", to: "/cart" }, { label: "Checkout" }]}
      />
      <div className="shop-heading checkout-heading">
        <div>
          <span className="eyebrow">ALMOST AT YOUR DOOR</span>
          <h1>Delivery details</h1>
          <p>Tell us where to bring your fresh catch.</p>
        </div>
        <div className="checkout-step">
          <span className="step-active">1</span>
          <span />
          <span className="step-idle">2</span>
        </div>
      </div>
      <div className="checkout-layout">
        <form
          className="checkout-form"
          onSubmit={submit}
          onInvalidCapture={(event) =>
            checkoutDiagnostic("native-form-validation-failed", {
              fieldName: event.target.name || null,
              fieldType: event.target.type || null,
            })
          }
        >
          <section className="form-section">
            <div className="form-section-title">
              <span>01</span>
              <div>
                <h2>Your details</h2>
                <p>So we know who to thank.</p>
              </div>
            </div>
            <div className="form-grid">
              <label className="field full-field">
                Full name
                <input
                  name="name"
                  required
                  minLength="2"
                  autoComplete="name"
                  placeholder="e.g. Alex Morgan"
                />
              </label>
              <label className="field">
                Email address
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  placeholder="alex@example.com"
                />
              </label>
              <label className="field">
                Phone number
                <input
                  type="tel"
                  name="phone"
                  required
                  autoComplete="tel"
                  placeholder="+1 (555) 000-0000"
                />
              </label>
            </div>
          </section>
          <section className="form-section">
            <div className="form-section-title">
              <span>02</span>
              <div>
                <h2>Where to deliver</h2>
                <p>Our local team will take it from here.</p>
              </div>
            </div>
            <div className="form-grid">
              <label className="field full-field">
                Street address
                <input
                  name="address"
                  required
                  minLength="5"
                  autoComplete="street-address"
                  placeholder="House number and street"
                />
              </label>
              <label className="field">
                City
                <input
                  name="city"
                  required
                  autoComplete="address-level2"
                  placeholder="Your city"
                />
              </label>
              <label className="field">
                Postal code
                <input
                  name="postal"
                  required
                  minLength="3"
                  autoComplete="postal-code"
                  placeholder="Postal code"
                />
              </label>
              <label className="field full-field">
                Delivery instructions <span className="optional">Optional</span>
                <textarea
                  name="instructions"
                  rows="3"
                  placeholder="Gate code, best place to leave your order…"
                />
              </label>
            </div>
          </section>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {quoteError && (
            <p className="form-error" role="alert">
              Could not verify your order summary: {quoteError}
            </p>
          )}
          {quoteNeedsReview && (
            <p className="form-error" role="alert">
              A product price changed. Review and accept the new price in your
              basket before continuing. <Link to="/cart">Review basket</Link>
            </p>
          )}
          <div className="checkout-disclaimer">
            <ShieldCheck size={17} />
            <span>
              Prices, stock and the INR amount are verified by the server.
              Inventory is reserved during checkout and released only after a
              confirmed failed or expired payment.
            </span>
          </div>
          <button
            className="button button-primary place-order"
            type="submit"
            disabled={paymentButtonDisabled}
            onClick={() =>
              checkoutDiagnostic("continue-payment-button-click")
            }
          >
            {submitting
              ? "Preparing secure payment…"
              : "Continue to secure payment"}{" "}
            <ArrowRight size={17} />
          </button>
        </form>
        <aside className="order-summary checkout-summary">
          <h2>Your seafood</h2>
          {(quote?.items || cart.items).map((item) => {
            const id = item.productId || item.id;
            const name = item.productName || item.name;
            const price = item.unitPrice ?? item.price;
            return (
              <div className="checkout-item" key={id}>
                <Image src={item.image} alt={name} />
                <span>
                  <b>{name}</b>
                  <small>
                    {item.quantity} × {currency(price)} / {item.unit}
                  </small>
                </span>
                <strong>{currency(price * item.quantity)}</strong>
              </div>
            );
          })}
          <div className="summary-rule" />
          <div className="summary-line">
            <span>Subtotal</span>
            <b>{currency(quote?.subtotal ?? cart.subtotal)}</b>
          </div>
          <div className="summary-line">
            <span>Delivery</span>
            <b>
              {(quote?.deliveryFee ?? cart.delivery)
                ? currency(quote?.deliveryFee ?? cart.delivery)
                : "On us"}
            </b>
          </div>
          <div className="summary-rule" />
          <div className="summary-line summary-total">
            <span>Total</span>
            <b>{currency(quote?.total ?? cart.total)}</b>
          </div>
          <div className="demo-payment">
            <PackageCheck size={16} /> Carefully packed, delivered cold
          </div>
        </aside>
      </div>
    </PageShell>
  );
}
function OrderSuccess({ order }) {
  const display = order || null;
  const { user } = useAuth();
  const confirmationRef = new URLSearchParams(window.location.search).get(
    "ref",
  );
  const [loadedOrder, setLoadedOrder] = useState(null);
  const [loadingOrder, setLoadingOrder] = useState(Boolean(confirmationRef));
  useEffect(() => {
    if (!confirmationRef || !user) {
      setLoadingOrder(false);
      return undefined;
    }
    let active = true;
    setLoadingOrder(true);
    const request =
      user.role === "admin"
        ? orderApi.getAdminByReference(confirmationRef)
        : orderApi.getByReference(confirmationRef);
    request
      .then((result) => {
        if (active) setLoadedOrder(fromApiOrder(result));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingOrder(false);
      });
    return () => {
      active = false;
    };
  }, [confirmationRef, user?.id, user?.role]);
  const confirmedOrder = loadedOrder || display;
  const paymentConfirmed = confirmedOrder?.paymentStatus === "PAID";
  if (loadingOrder)
    return (
      <PageShell>
        <div className="empty-state">
          <span className="empty-icon">
            <PackageCheck size={28} />
          </span>
          <h2>Loading your order…</h2>
        </div>
      </PageShell>
    );
  if (!confirmedOrder)
    return (
      <PageShell>
        <div className="not-found">
          <h1>No recent order to show.</h1>
          <p>Sign in to view an order, or place an order from your basket.</p>
          <Link to="/shop" className="button button-primary">
            Browse seafood
          </Link>
        </div>
      </PageShell>
    );
  return (
    <PageShell>
      <div className="success-page">
        <div className="success-icon">
          {paymentConfirmed ? <Check size={30} /> : <Clock3 size={30} />}
        </div>
        <span className="eyebrow">
          {paymentConfirmed ? "PAYMENT CONFIRMED" : "PAYMENT NOT CONFIRMED"}
        </span>
        <h1>
          {paymentConfirmed
            ? "Your order is in good hands."
            : "Your order is awaiting payment."}
        </h1>
        <p className="success-lead">
          {paymentConfirmed
            ? "Razorpay confirmed your payment. A fresh catch is one step closer to your table."
            : "We have not confirmed a payment yet. Your basket and reserved items remain available while you retry checkout."}
        </p>
        <div className="order-reference">
          <span>ORDER REFERENCE</span>
          <b>{confirmedOrder.id}</b>
          <small>
            Placed {dateLabel(confirmedOrder.date)} · Fulfillment:{" "}
            {confirmedOrder.status} · Payment: {confirmedOrder.paymentStatus}
          </small>
        </div>
        <div className="success-details">
          <div>
            <h3>What's in your order</h3>
            {confirmedOrder.items.map((item) => (
              <div className="success-item" key={item.productId}>
                <span>
                  {item.quantity} × {item.name}
                </span>
                <b>{currency(item.price * item.quantity)}</b>
              </div>
            ))}
            <div className="summary-rule" />
            <div className="success-total">
              <span>Order total</span>
              <b>{currency(confirmedOrder.total)}</b>
            </div>
          </div>
          <div>
            <h3>Delivery address</h3>
            <p>
              {confirmedOrder.customer}
              <br />
              {confirmedOrder.address}
              <br />
              {confirmedOrder.city}, {confirmedOrder.postal}
              <br />
              {confirmedOrder.phone}
            </p>
            {confirmedOrder.instructions && (
              <small>Note: {confirmedOrder.instructions}</small>
            )}
          </div>
        </div>
        <div className="success-disclaimer">
          <ShieldCheck size={17} /> Payment status reflects server-side Razorpay
          verification; fulfillment status is tracked separately.
        </div>
        <div className="success-actions">
          {paymentConfirmed ? (
            <Link className="button button-primary" to="/shop">
              Continue shopping <ArrowRight size={16} />
            </Link>
          ) : (
            <Link className="button button-primary" to="/checkout">
              Retry secure payment <ArrowRight size={16} />
            </Link>
          )}
          <Link className="button button-outline" to="/my-orders">
            View my orders
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
function MyOrders({ orders, orderState, setOrders }) {
  const { user } = useAuth();
  const [cancelling, setCancelling] = useState("");
  const [actionError, setActionError] = useState("");
  const cancelOrder = async (order) => {
    if (!window.confirm(`Cancel order ${order.id}?`)) return;
    setCancelling(order._id);
    setActionError("");
    try {
      const updated = fromApiOrder(await orderApi.cancel(order._id));
      setOrders((current) =>
        current.map((item) => (item._id === updated._id ? updated : item)),
      );
      window.dispatchEvent(new CustomEvent("aquamart:inventory-changed"));
    } catch (error) {
      setActionError(error.message);
    } finally {
      setCancelling("");
    }
  };
  return (
    <PageShell>
      <Breadcrumb items={[{ label: "My orders" }]} />
      <div className="shop-heading">
        <div>
          <span className="eyebrow">YOUR AQUAMART HISTORY</span>
          <h1>Orders, past and present.</h1>
          <p>A handy place to see how your good catches are getting on.</p>
        </div>
      </div>
      {!user ? (
        <div className="empty-state">
          <span className="empty-icon">
            <ShieldCheck size={28} />
          </span>
          <h2>Sign in to see your orders.</h2>
          <p>Your order history is private to your account.</p>
          <Link className="button button-primary" to="/login">
            Sign in or register
          </Link>
        </div>
      ) : user.role !== "customer" ? (
        <div className="empty-state">
          <span className="empty-icon">
            <ShieldCheck size={28} />
          </span>
          <h2>Customer order history is for customer accounts.</h2>
          <p>Sign out of the admin account to continue as a customer.</p>
        </div>
      ) : orderState.loading ? (
        <div className="empty-state" role="status">
          <span className="loading-spinner" />
          <h2>Loading your orders…</h2>
        </div>
      ) : orderState.error ? (
        <div className="empty-state catalog-error" role="alert">
          <h2>Order history could not be loaded.</h2>
          <p>{orderState.error}</p>
          <button className="button button-primary" onClick={orderState.reload}>
            Try again
          </button>
        </div>
      ) : orders.length ? (
        <div className="customer-orders">
          {actionError && (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          )}
          {orders.map((order) => (
            <article className="customer-order" key={order.id}>
              <div className="customer-order-head">
                <div>
                  <span className="eyebrow">ORDER {order.id}</span>
                  <small>Placed {dateLabel(order.date)}</small>
                </div>
                <span
                  className={`status-pill status-${order.status.toLowerCase()}`}
                >
                  {order.status}
                </span>
              </div>
              <div className="customer-order-content">
                <div className="order-thumbs">
                  {order.items.slice(0, 3).map((item) => {
                    const p = initialProducts.find(
                      (prod) => prod.id === item.productId,
                    );
                    return (
                      <Image
                        key={item.productId}
                        src={item.image || p?.image}
                        alt={item.name}
                      />
                    );
                  })}
                </div>
                <div className="order-description">
                  <b>{order.items.map((item) => item.name).join(", ")}</b>
                  <span>
                    {order.items.reduce((sum, item) => sum + item.quantity, 0)}{" "}
                    item(s) · {order.city}
                  </span>
                  <details className="order-items-details">
                    <summary>View items and prices</summary>
                    {order.items.map((item) => (
                      <span key={item.productId}>
                        {item.quantity} × {item.name} at {currency(item.price)}
                      </span>
                    ))}
                  </details>
                </div>
                <strong>{currency(order.total)}</strong>
                <Link
                  className="order-view"
                  to={`/order-success?ref=${order.id}`}
                  state={{ order }}
                  aria-label={`View details for order ${order.id}`}
                >
                  <ArrowRight size={17} />
                </Link>
              </div>
              <div className="order-progress">
                <span className="progress-line">
                  <i
                    style={{
                      width: `${Math.max(10, (statuses.indexOf(order.status) / 4) * 100)}%`,
                    }}
                  />
                </span>
                <small>
                  {order.status === "Delivered"
                    ? "Delivered with care"
                    : order.status === "Cancelled"
                      ? "Order cancelled"
                      : "We’ll keep you posted as it moves along."}
                </small>
              </div>
              {["Pending", "Confirmed", "Processing"].includes(
                order.status,
              ) && (
                <button
                  className="button button-outline customer-cancel-order"
                  onClick={() => cancelOrder(order)}
                  disabled={cancelling === order._id}
                >
                  {cancelling === order._id ? "Cancelling…" : "Cancel order"}
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <h2>No orders just yet.</h2>
          <p>Your first good catch is waiting.</p>
          <Link className="button button-primary" to="/shop">
            Shop seafood
          </Link>
        </div>
      )}
    </PageShell>
  );
}

function AccountPage() {
  const {
    user,
    loading,
    busy,
    restoreError,
    retryRestore,
    login,
    register,
    logout,
  } =
    useAuth();
  const navigate = useNavigate();
  const [locationSearch] = useSearchParams();
  const returnTo = locationSearch.get("return");
  const [mode, setMode] = useState("login");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const values = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    );
    try {
      if (mode === "login") {
        await login({ email: values.email, password: values.password });
      } else {
        await register({
          name: values.name,
          email: values.email,
          password: values.password,
          phone: values.phone,
        });
      }
      navigate(returnTo === "/checkout" ? "/checkout" : "/", {
        replace: true,
      });
    } catch (requestError) {
      const fieldErrors = Array.isArray(requestError.details)
        ? requestError.details.map(
            ({ field, message }) => `${field}: ${message}`,
          )
        : [];
      setError(
        fieldErrors.length ? fieldErrors.join(" ") : requestError.message,
      );
    }
  };
  if (!loading && user?.role === "admin")
    return <Navigate to="/admin" replace />;
  return (
    <>
      <Header />
      <PageShell>
        <Breadcrumb items={[{ label: "Account" }]} />
        {notice && (
          <p className="account-notice" role="status">
            {notice}
          </p>
        )}
        {restoreError && (
          <div className="catalog-message catalog-error" role="alert">
            Account status could not be verified: {restoreError}. You can still
            sign in below.
            <button
              className="button button-outline"
              onClick={() => void retryRestore()}
            >
              Retry account check
            </button>
          </div>
        )}
        <div className="account-wrap">
          <section className="account-card">
            {loading ? (
              <div className="auth-loading" role="status" aria-live="polite">
                <span className="loading-spinner" />
                <p>Checking your account…</p>
              </div>
            ) : user ? (
              <>
                <span className="empty-icon">
                  <Users size={26} />
                </span>
                <span className="eyebrow">AQUAMART ACCOUNT</span>
                <h1>Welcome, {user.name}.</h1>
                <p>
                  Signed in as {user.email} · {user.role}
                </p>
                <div className="account-actions">
                  <Link
                    className="button button-primary"
                    to={user.role === "admin" ? "/admin" : "/my-orders"}
                  >
                    {user.role === "admin"
                      ? "Open admin workspace"
                      : "View my orders"}
                    <ArrowRight size={16} />
                  </Link>
                  <button
                    className="button button-outline"
                    onClick={() => {
                      void logout().then(() =>
                        setNotice("You have been signed out."),
                      );
                    }}
                  >
                    Sign out
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="eyebrow">
                  YOUR AQUAMART ACCOUNT
                </span>
                <h1>
                  {mode === "login" ? "Welcome back." : "Come on in."}
                </h1>
                <p>
                  {mode === "login"
                    ? "Sign in to place an order and follow your deliveries."
                    : "Create an account to keep your orders in one place."}
                </p>
                <div className="account-tabs">
                  <button
                    className={mode === "login" ? "selected" : ""}
                    onClick={() => {
                      setMode("login");
                      setError("");
                    }}
                  >
                    Sign in
                  </button>
                  <button
                    className={mode === "register" ? "selected" : ""}
                    onClick={() => {
                      setMode("register");
                      setError("");
                    }}
                  >
                    Create account
                  </button>
                </div>
                <form className="account-form" onSubmit={submit}>
                  {mode === "register" && (
                    <>
                      <label className="field">
                        Full name
                        <input
                          name="name"
                          autoComplete="name"
                          required
                          minLength="2"
                          maxLength="100"
                        />
                      </label>
                      <label className="field">
                        Phone number
                        <input
                          name="phone"
                          type="tel"
                          autoComplete="tel"
                          required
                          minLength="7"
                          maxLength="30"
                        />
                      </label>
                    </>
                  )}
                  <label className="field">
                    Email address
                    <input
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                    />
                  </label>
                  <label className="field">
                    Password
                    <input
                      name="password"
                      type="password"
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      required
                      minLength="8"
                      maxLength="128"
                    />
                  </label>
                  {error && (
                    <p className="form-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    className="button button-primary"
                    type="submit"
                    disabled={busy}
                  >
                    {busy
                      ? "Please wait…"
                      : mode === "login"
                        ? "Sign in"
                        : "Create account"}
                    <ArrowRight size={16} />
                  </button>
                  <small>
                    Authentication is handled by the AquaMart API using a secure
                    HttpOnly cookie. Passwords and tokens are never stored in
                    browser storage.
                  </small>
                </form>
                {mode === "login" && (
                  <p className="customer-admin-login">
                    Are you an administrator?{" "}
                    <Link
                      className="customer-admin-login-link"
                      to="/admin/login"
                    >
                      Admin Login
                    </Link>
                  </p>
                )}
              </>
            )}
          </section>
          <aside className="account-side">
            <span className="account-side-icon">
              <ShieldCheck size={23} />
            </span>
            <h2>Good things, kept together.</h2>
            <p>
              Your account keeps your delivery details and order history
              together, so your next good catch is easy to find.
            </p>
            <span>
              <PackageCheck size={16} /> Order tracking
            </span>
            <span>
              <ShoppingBag size={16} /> Faster checkout
            </span>
          </aside>
        </div>
      </PageShell>
      <Footer />
    </>
  );
}

function AccountRedirect() {
  const [locationSearch] = useSearchParams();
  const returnTo = locationSearch.get("return");
  if (returnTo?.startsWith("/admin")) {
    return (
      <Navigate
        to={`/admin/login?return=${encodeURIComponent(returnTo)}`}
        replace
      />
    );
  }
  return (
    <Navigate
      to={returnTo === "/checkout" ? "/login?return=%2Fcheckout" : "/login"}
      replace
    />
  );
}

function AdminLoginPage() {
  const { user, loading, busy, restoreError, retryRestore, loginAdmin } =
    useAuth();
  const navigate = useNavigate();
  const [locationSearch] = useSearchParams();
  const returnTo = locationSearch.get("return");
  const adminDestination = [
    "/admin",
    "/admin/products",
    "/admin/orders",
  ].includes(returnTo)
    ? returnTo
    : "/admin";
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    const values = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    );
    try {
      const authenticatedUser = await loginAdmin({
        email: values.email,
        password: values.password,
      });
      if (authenticatedUser.role !== "admin") {
        throw new Error("This account does not have administrator access.");
      }
      navigate(adminDestination, { replace: true });
    } catch (requestError) {
      setError(requestError.message || "Could not sign in.");
    }
  };

  if (!loading && user?.role === "admin")
    return <Navigate to={adminDestination} replace />;

  return (
    <main className="admin-login-page">
      <section className="admin-login-card">
        <Link className="admin-login-brand" to="/" aria-label="AquaMart home">
          <span className="tectra-logo-panel" aria-label="Tectra Technologies">
            <img
              className="tectra-logo"
              src="/assets/tectra-logo-footer.webp"
              alt="Tectra Technologies"
            />
          </span>
          <span>
            AquaMart
            <small>MANAGEMENT PORTAL</small>
          </span>
        </Link>
        <div className="admin-login-label">
          <ShieldCheck size={17} />
          Administrator access
        </div>
        <h1>Sign in to your workspace</h1>
        <p className="admin-login-description">
          Use your administrator account to manage the AquaMart marketplace.
          Admin accounts are created by the system administrator.
        </p>
        {loading && (
          <p className="admin-login-status" role="status">
            Checking your current session…
          </p>
        )}
        {restoreError && (
          <div className="admin-login-error" role="alert">
            <span>Could not verify the current session: {restoreError}</span>
            <button type="button" onClick={() => void retryRestore()}>
              Retry
            </button>
          </div>
        )}
        <form className="admin-login-form" onSubmit={submit}>
          <label className="field">
            Administrator email
            <input
              name="email"
              type="email"
              autoComplete="username"
              required
            />
          </label>
          <label className="field">
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              minLength="8"
              maxLength="128"
              required
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button button-primary"
            type="submit"
            disabled={busy}
          >
            {busy ? "Verifying access…" : "Sign in to admin"}
            <ArrowRight size={16} />
          </button>
        </form>
        <div className="admin-login-links">
          <Link to="/login">Customer sign in</Link>
          <Link to="/">Back to storefront</Link>
        </div>
      </section>
    </main>
  );
}

function AdminShell({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  if (!user || user.role !== "admin")
    return (
      <>
        <Header />
        <PageShell>
          <div className="empty-state admin-access">
            <span className="empty-icon">
              <ShieldCheck size={28} />
            </span>
            <h2>Administrator access required.</h2>
            <p>
              Sign in with an administrator account to manage the AquaMart
              marketplace.
            </p>
            <Link
              className="button button-primary"
              to={`/admin/login?return=${encodeURIComponent(location.pathname)}`}
            >
              Administrator sign in <ArrowRight size={16} />
            </Link>
            <Link className="text-link" to="/">
              Return to the shop
            </Link>
          </div>
        </PageShell>
        <Footer />
      </>
    );
  return (
    <div className="admin-layout">
      <aside className="admin-sidebar">
        <Link className="brand admin-brand" to="/">
          <span className="brand-mark">
            <Waves size={21} />
          </span>
          <span>
            Aqua<span>Mart</span>
            <small>ADMIN STUDIO</small>
          </span>
        </Link>
        <div className="admin-label">WORKSPACE</div>
        <NavLink end to="/admin">
          <LayoutDashboard size={17} /> Overview
        </NavLink>
        <NavLink to="/admin/products">
          <Boxes size={17} /> Products
        </NavLink>
        <NavLink to="/admin/orders">
          <ClipboardList size={17} /> Orders
        </NavLink>
        <div className="admin-sidebar-bottom">
          <div className="admin-user">
            <span>AM</span>
            <div>
              <b>{user.name}</b>
              <small>{user.email}</small>
            </div>
          </div>
          <Link to="/" className="back-store">
            <ArrowLeft size={15} /> Back to storefront
          </Link>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">
          <div>
            <span className="admin-breadcrumb">
              AQUAMART <ChevronRight size={13} /> ADMIN
            </span>
            <b>Marketplace overview</b>
          </div>
          <div className="admin-topbar-actions">
            <button
              type="button"
              className="button button-outline button-small"
              onClick={() => {
                void logout().then(() =>
                  navigate("/admin/login", { replace: true }),
                );
              }}
            >
              <LogOut size={14} /> Sign out
            </button>
            <Link to="/" className="button button-outline button-small">
              View storefront <ArrowUpRight size={14} />
            </Link>
          </div>
        </header>
        <div className="admin-content">{children}</div>
      </main>
    </div>
  );
}
function StatusPill({ status }) {
  return (
    <span className={`status-pill status-${status.toLowerCase()}`}>
      {status}
    </span>
  );
}
function AdminDashboard({ products, orders }) {
  const [dashboardData, setDashboardData] = useState(null);
  const { user } = useAuth();
  useEffect(() => {
    if (user?.role !== "admin") return undefined;
    let active = true;
    adminApi
      .dashboard()
      .then((data) => {
        if (active) setDashboardData(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, user?.role]);
  const revenue = orders
    .filter((o) => o.status !== "Cancelled")
    .reduce((sum, o) => sum + o.total, 0);
  const pending = orders.filter((o) =>
    ["Pending", "Confirmed"].includes(o.status),
  ).length;
  const bars = [34, 48, 41, 64, 52, 76, 62, 84, 70, 95, 79, 100];
  return (
    <AdminShell>
      <div className="admin-page-head">
        <div>
          <span className="eyebrow">TUESDAY, DECEMBER 23, 2026</span>
          <h1>Good morning, team.</h1>
          <p>Here's what's happening across your seafood counter.</p>
        </div>
        <span className="demo-data-badge">
          <span className="live-dot" /> Live API data
        </span>
      </div>
      <div className="admin-kpis">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Total orders</span>
            <span className="kpi-icon blue">
              <ShoppingBag size={18} />
            </span>
          </div>
          <strong>
            {(dashboardData?.orderCount ?? orders.length)
              .toString()
              .padStart(2, "0")}
          </strong>
          <small>
            <TrendingUp size={13} /> Orders in database
          </small>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Demo revenue</span>
            <span className="kpi-icon green">
              <CircleDollarSign size={18} />
            </span>
          </div>
          <strong>{currency(dashboardData?.orderValue ?? revenue)}</strong>
          <small>Order value only · no payments collected</small>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Active products</span>
            <span className="kpi-icon orange">
              <Boxes size={18} />
            </span>
          </div>
          <strong>
            {dashboardData?.productCount ??
              products.filter((p) => p.stock > 0 && p.active !== false).length}
          </strong>
          <small>{products.length} products in catalog</small>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Need attention</span>
            <span className="kpi-icon rose">
              <Clock3 size={18} />
            </span>
          </div>
          <strong>
            {(dashboardData?.pendingCount ?? pending)
              .toString()
              .padStart(2, "0")}
          </strong>
          <small>Pending or confirmed orders</small>
        </div>
      </div>
      <div className="admin-dashboard-grid">
        <section className="admin-panel sales-panel">
          <div className="panel-head">
            <div>
              <h2>Sales overview</h2>
              <p>Illustrative chart · payment history is not charted</p>
            </div>
            <select aria-label="Sales chart period">
              <option>Last 12 months</option>
              <option>Last 30 days</option>
            </select>
          </div>
          <div className="chart-wrap">
            <div className="chart-y">
              <span>₹1k</span>
              <span>₹750</span>
              <span>₹500</span>
              <span>₹250</span>
              <span>₹0</span>
            </div>
            <div className="chart">
              <div className="chart-gridlines">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <div className="chart-bars">
                {bars.map((height, index) => (
                  <div className="chart-column" key={index}>
                    <span style={{ height: `${height}%` }} />
                    <small>
                      {
                        [
                          "Jan",
                          "Feb",
                          "Mar",
                          "Apr",
                          "May",
                          "Jun",
                          "Jul",
                          "Aug",
                          "Sep",
                          "Oct",
                          "Nov",
                          "Dec",
                        ][index]
                      }
                    </small>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="chart-legend">
            <span />
            <b>Demo sales</b>
            <small>Values shown are illustrative only</small>
          </div>
        </section>
        <section className="admin-panel top-products">
          <div className="panel-head">
            <div>
              <h2>Popular at the counter</h2>
              <p>Top picks by mock popularity</p>
            </div>
            <Link className="text-link" to="/admin/products">
              View catalog <ArrowRight size={14} />
            </Link>
          </div>
          {[...products]
            .sort((a, b) => b.popularity - a.popularity)
            .slice(0, 4)
            .map((product, index) => (
              <div className="top-product" key={product.id}>
                <span className="top-rank">0{index + 1}</span>
                <Image src={product.image} alt={product.name} />
                <span className="top-product-name">
                  <b>{product.name}</b>
                  <small>{product.category}</small>
                </span>
                <strong>{currency(product.price)}</strong>
              </div>
            ))}
        </section>
      </div>
      <section className="admin-panel recent-panel">
        <div className="panel-head">
          <div>
            <h2>Recent orders</h2>
            <p>Your latest customer orders</p>
          </div>
          <Link className="text-link" to="/admin/orders">
            All orders <ArrowRight size={14} />
          </Link>
        </div>
        <AdminOrderTable orders={orders.slice(0, 4)} compact />
      </section>
      <div className="admin-disclaimer">
        <ShieldCheck size={16} /> Order value is not collected revenue; only
        backend-verified payment states are reported as paid.
      </div>
    </AdminShell>
  );
}
function AdminOrderTable({ orders, onStatusChange }) {
  return (
    <div className="table-scroll">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Date</th>
            <th>Total</th>
            <th>Payment</th>
            <th>Items</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <td>
                <b className="table-order-id">{order.id}</b>
              </td>
              <td>
                <span className="customer-cell">
                  <b>{order.customer}</b>
                  <small>{order.email}</small>
                </span>
              </td>
              <td>{dateLabel(order.date)}</td>
              <td>
                <b>{currency(order.total)}</b>
              </td>
              <td>
                <span className="customer-cell">
                  <b>
                    {order.payment?.status || order.paymentStatus || "unpaid"}
                  </b>
                  <small>
                    {order.payment?.razorpayPaymentId ||
                      order.payment?.razorpayOrderId ||
                      "No gateway reference"}
                  </small>
                </span>
              </td>
              <td>
                <details className="order-items-details">
                  <summary>{order.items.length} line(s)</summary>
                  {order.items.map((item, index) => (
                    <span key={`${item.productId}-${index}`}>
                      {item.quantity} × {item.name} at {currency(item.price)}
                    </span>
                  ))}
                </details>
              </td>
              <td>
                {onStatusChange ? (
                  <select
                    className={`status-select status-${order.status.toLowerCase()}`}
                    value={order.status}
                    onChange={(e) => onStatusChange(order.id, e.target.value)}
                    aria-label={`Update order ${order.id} status`}
                  >
                    {[
                      order.status,
                      ...(statusTransitions[order.status] || []),
                    ].map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                ) : (
                  <StatusPill status={order.status} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!orders.length && (
        <div className="table-empty">No orders match your search.</div>
      )}
    </div>
  );
}
function OrderManagement({ orders, setOrders, orderState, setProducts }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All statuses");
  const filtered = orders.filter(
    (order) =>
      (filter === "All statuses" || order.status === filter) &&
      `${order.id} ${order.customer} ${order.email}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const setStatus = async (id, status) => {
    const order = orders.find((item) => item.id === id);
    if (!order?._id) return;
    try {
      const updated = await orderApi.updateStatus(order._id, status);
      setOrders((list) =>
        list.map((item) => (item.id === id ? fromApiOrder(updated) : item)),
      );
      if (status === "Cancelled") {
        window.dispatchEvent(new CustomEvent("aquamart:inventory-changed"));
        productApi
          .list({ includeInactive: true, limit: 100 })
          .then(({ data }) => setProducts(data.map(fromApiProduct)))
          .catch(() => {});
      }
    } catch (error) {
      window.alert(error.message);
    }
  };
  return (
    <AdminShell>
      <div className="admin-page-head">
        <div>
          <span className="eyebrow">FULFILMENT DESK</span>
          <h1>Orders</h1>
          <p>Keep every good catch moving toward its new home.</p>
        </div>
        <span className="demo-data-badge">
          <span className="live-dot" /> Live API orders
        </span>
      </div>
      <div className="admin-panel management-panel">
        {orderState.loading ? (
          <p role="status">Loading orders from the server…</p>
        ) : orderState.error ? (
          <div className="catalog-error" role="alert">
            <p>{orderState.error}</p>
            <button
              className="button button-outline"
              onClick={orderState.reload}
            >
              Retry loading orders
            </button>
          </div>
        ) : null}
        <div className="management-toolbar">
          <div className="admin-search">
            <Search size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reference or customer"
              aria-label="Search orders"
            />
          </div>
          <select
            className="admin-filter-select"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter by order status"
          >
            <option>All statuses</option>
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <span className="table-result-count">{filtered.length} orders</span>
        </div>
        {!orderState.error && (
          <AdminOrderTable orders={filtered} onStatusChange={setStatus} />
        )}
        <div className="admin-table-note">
          <ShieldCheck size={15} /> Payment lifecycle is provider-verified and
          separate from fulfillment status.
        </div>
      </div>
    </AdminShell>
  );
}
function ProductModal({ product, categories, onClose, onSave }) {
  const [values, setValues] = useState(
    product || {
      name: "",
      category: categories[0]?.name || "",
      description: "",
      image: "",
      price: "",
      unit: "kg",
      stock: "",
      rating: 4.7,
      popularity: 70,
    },
  );
  const change = (e) =>
    setValues((current) => ({ ...current, [e.target.name]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    onSave({
      ...values,
      id: product?.id || `product-${Date.now()}`,
      price: Number(values.price),
      stock: Number(values.stock),
      availability: Number(values.stock) > 0,
      rating: Number(values.rating || 4.5),
      popularity: Number(values.popularity || 50),
    });
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="product-modal" onSubmit={submit}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">CATALOG MANAGEMENT</span>
            <h2>{product ? "Edit product" : "Add a product"}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X />
          </button>
        </div>
        <div className="modal-body">
          <label className="field">
            Product name
            <input
              name="name"
              value={values.name}
              onChange={change}
              required
              placeholder="e.g. Coastal cod fillets"
            />
          </label>
          <div className="form-grid">
            <label className="field">
              Category
              <select name="category" value={values.category} onChange={change}>
                {[
                  ...new Set(
                    [
                      values.category,
                      ...categories.map((item) => item.name),
                    ].filter(Boolean),
                  ),
                ].map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Price per kg
              <input
                name="price"
                type="number"
                min="0.01"
                step="0.01"
                value={values.price}
                onChange={change}
                required
              />
            </label>
            <label className="field">
              Unit
              <input
                name="unit"
                value={values.unit}
                onChange={change}
                required
              />
            </label>
            <label className="field">
              Stock quantity
              <input
                name="stock"
                type="number"
                min="0"
                step="1"
                value={values.stock}
                onChange={change}
                required
              />
            </label>
          </div>
          <label className="field">
            Product image URL
            <input
              name="image"
              type="url"
              value={values.image}
              onChange={change}
              required
              placeholder="https://…"
            />
          </label>
          <label className="field">
            Description
            <textarea
              name="description"
              rows="3"
              value={values.description}
              onChange={change}
              required
            />
          </label>
        </div>
        <div className="modal-actions">
          <button
            className="button button-outline"
            type="button"
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="button button-primary" type="submit">
            {product ? "Save changes" : "Add product"} <Check size={15} />
          </button>
        </div>
      </form>
    </div>
  );
}
function ProductManagement({
  products,
  setProducts,
  categories,
  categoryState,
  catalogState,
}) {
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [notice, setNotice] = useState("");
  const filtered = products.filter((p) =>
    `${p.name} ${p.category}`.toLowerCase().includes(query.toLowerCase()),
  );
  const saveProduct = async (product) => {
    try {
      const saved =
        modal === "new"
          ? await productApi.create(product)
          : await productApi.update(product.id, product);
      const normalized = fromApiProduct(saved);
      setProducts((list) =>
        modal === "new"
          ? [normalized, ...list]
          : list.map((item) => (item.id === normalized.id ? normalized : item)),
      );
      setModal(null);
      setNotice(
        modal === "new"
          ? "Product added to the database."
          : "Product changes saved to the database.",
      );
    } catch (error) {
      setNotice(error.message);
    }
    window.setTimeout(() => setNotice(""), 4000);
  };
  const removeProduct = async () => {
    try {
      await productApi.remove(confirm.id);
      setProducts((list) => list.filter((p) => p.id !== confirm.id));
      setConfirm(null);
      setNotice("Product deactivated in the database.");
    } catch (error) {
      setNotice(error.message);
    }
    window.setTimeout(() => setNotice(""), 4000);
  };
  const toggleActive = async (product) => {
    try {
      const saved = await productApi.update(product.id, {
        ...product,
        active: product.active === false,
      });
      const normalized = fromApiProduct(saved);
      setProducts((list) =>
        list.map((item) => (item.id === product.id ? normalized : item)),
      );
    } catch (error) {
      setNotice(error.message);
      window.setTimeout(() => setNotice(""), 4000);
    }
  };
  return (
    <AdminShell>
      <div className="admin-page-head">
        <div>
          <span className="eyebrow">THE SEAFOOD CATALOG</span>
          <h1>Products</h1>
          <p>Keep your fresh picks and stock levels in order.</p>
        </div>
        <button
          className="button button-primary"
          onClick={() => setModal("new")}
          disabled={categoryState.loading || !categories.length}
        >
          <Plus size={17} /> Add product
        </button>
      </div>
      {notice && (
        <div className="admin-notice" role="status">
          <CheckCircle2 size={17} />
          {notice}
        </div>
      )}
      {categoryState.error && (
        <div className="catalog-message catalog-error" role="alert">
          Product categories could not be loaded: {categoryState.error}{" "}
          <button className="text-link" onClick={categoryState.retry}>
            Try again
          </button>
        </div>
      )}
      <div className="admin-panel management-panel">
        {catalogState.loading && (
          <p className="catalog-message">Loading products from the catalog…</p>
        )}
        {catalogState.error && (
          <div className="catalog-message catalog-error" role="alert">
            Products could not be loaded: {catalogState.error}{" "}
            <button className="text-link" onClick={catalogState.retry}>
              Try again
            </button>
          </div>
        )}
        <div className="management-toolbar">
          <div className="admin-search">
            <Search size={17} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search product or category"
              aria-label="Search products"
            />
          </div>
          <span className="table-result-count">{filtered.length} products</span>
        </div>
        <div className="table-scroll">
          <table className="admin-table product-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price / unit</th>
                <th>Stock</th>
                <th>Availability</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((product) => (
                <tr key={product.id}>
                  <td>
                    <span className="admin-product-cell">
                      <Image src={product.image} alt={product.name} />
                      <b>{product.name}</b>
                    </span>
                  </td>
                  <td>{product.category}</td>
                  <td>
                    <b>{currency(product.price)}</b> / {product.unit}
                  </td>
                  <td>
                    {product.stock} {product.unit}
                  </td>
                  <td>
                    <button
                      className={`availability-toggle ${product.active !== false ? "is-active" : ""}`}
                      onClick={() => toggleActive(product)}
                      aria-label={`Toggle ${product.name} availability`}
                    >
                      <i />
                      {product.active !== false ? "Active" : "Inactive"}
                    </button>
                  </td>
                  <td>
                    <div className="table-actions">
                      <button
                        onClick={() => setModal(product)}
                        aria-label={`Edit ${product.name}`}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="delete-action"
                        onClick={() => setConfirm(product)}
                        aria-label={`Delete ${product.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!catalogState.loading && !catalogState.error && !filtered.length && (
            <div className="table-empty">No products found.</div>
          )}
        </div>
        <div className="admin-table-note">
          <Boxes size={15} /> Product changes are saved to the catalog database.
        </div>
      </div>
      {modal && (
        <ProductModal
          product={modal === "new" ? null : modal}
          categories={categories}
          onClose={() => setModal(null)}
          onSave={saveProduct}
        />
      )}
      {confirm && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirm(null);
          }}
        >
          <div className="confirm-modal">
            <span className="confirm-icon">
              <Trash2 size={22} />
            </span>
            <h2>Remove {confirm.name}?</h2>
            <p>
              This will remove this product from the local catalog. This action
              can’t be undone.
            </p>
            <div className="modal-actions">
              <button
                className="button button-outline"
                onClick={() => setConfirm(null)}
              >
                Keep product
              </button>
              <button className="button button-danger" onClick={removeProduct}>
                Remove product
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
function RoutedApp({
  products,
  setProducts,
  categories,
  categoryState,
  catalogState,
  orders,
  setOrders,
  orderState,
  lastOrder,
  setLastOrder,
}) {
  const location = useLocation();
  const passedOrder = location.state?.order;
  return (
    <Routes>
      <Route
        path="/"
        element={
          <>
            <Header />
            <Home
              products={products}
              categories={categories}
              categoryState={categoryState}
              catalogState={catalogState}
            />
            <Footer />
          </>
        }
      />
      <Route
        path="/shop"
        element={
          <>
            <Header />
            <Shop
              products={products}
              catalogProducts={products}
              categories={categories}
              categoryState={categoryState}
            />
            <Footer />
          </>
        }
      />
      <Route
        path="/product/:id"
        element={
          <>
            <Header />
            <ProductDetails products={products} />
            <Footer />
          </>
        }
      />
      <Route
        path="/cart"
        element={
          <>
            <Header />
            <CartPage />
            <Footer />
          </>
        }
      />
      <Route
        path="/checkout"
        element={
          <>
            <Header />
            <Checkout
              onCreateOrder={(order) => {
                setLastOrder(order);
                setOrders((list) => [order, ...list]);
              }}
            />
            <Footer />
          </>
        }
      />
      <Route
        path="/order-success"
        element={
          <>
            <Header />
            <OrderSuccess order={passedOrder || lastOrder} />
            <Footer />
          </>
        }
      />
      <Route
        path="/my-orders"
        element={
          <>
            <Header />
            <MyOrders
              orders={orders}
              setOrders={setOrders}
              orderState={orderState}
            />
            <Footer />
          </>
        }
      />
      <Route path="/login" element={<AccountPage />} />
      <Route path="/account" element={<AccountRedirect />} />
      <Route path="/admin/login" element={<AdminLoginPage />} />
      <Route element={<RequireAdmin />}>
        <Route
          path="/admin"
          element={<AdminDashboard products={products} orders={orders} />}
        />
        <Route
          path="/admin/products"
          element={
            <ProductManagement
              products={products}
              setProducts={setProducts}
              categories={categories}
              categoryState={categoryState}
              catalogState={catalogState}
            />
          }
        />
        <Route
          path="/admin/orders"
          element={
            <OrderManagement
              orders={orders}
              setOrders={setOrders}
              orderState={orderState}
              setProducts={setProducts}
            />
          }
        />
      </Route>
      <Route
        path="*"
        element={
          <>
            <Header />
            <div className="not-found">
              <span className="eyebrow">404 · LOST AT SEA</span>
              <h1>This page has drifted away.</h1>
              <p>Let's get you back to something fresh.</p>
              <Link className="button button-primary" to="/">
                Back to AquaMart
              </Link>
            </div>
            <Footer />
          </>
        }
      />
    </Routes>
  );
}
function RequireAdmin() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <>
        <Header />
        <PageShell>
          <div
            className="empty-state auth-loading"
            role="status"
            aria-live="polite"
          >
            <span className="loading-spinner" />
            <h2>Verifying administrator access</h2>
          </div>
        </PageShell>
        <Footer />
      </>
    );
  }
  if (!user || user.role !== "admin") {
    const returnTo = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/admin/login?return=${encodeURIComponent(returnTo)}`}
        replace
      />
    );
  }
  return <Outlet />;
}
export default function App() {
  const { user } = useAuth();
  const [products, setProducts, catalogState] = useCatalog(user);
  const [categories, categoryState] = useCategories();
  const [orders, setOrders, orderState] = useOrders(user);
  const [lastOrder, setLastOrder] = useState(null);
  return (
    <RoutedApp
      products={products}
      setProducts={setProducts}
      categories={categories}
      categoryState={categoryState}
      catalogState={catalogState}
      orders={orders}
      setOrders={setOrders}
      orderState={orderState}
      lastOrder={lastOrder}
      setLastOrder={setLastOrder}
    />
  );
}
