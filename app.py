
from flask import Flask, jsonify, request, render_template, session, redirect, url_for
from functools import wraps
from werkzeug.security import generate_password_hash, check_password_hash
from pathlib import Path
from datetime import datetime, date
import sqlite3
import re
import os
import json

from dotenv import load_dotenv
from openai import OpenAI

app = Flask(__name__)

BASE_DIR = Path(__file__).resolve().parent
INSTANCE_DIR = BASE_DIR / "instance"
INSTANCE_DIR.mkdir(exist_ok=True)

DATA_DIR = Path(os.getenv("VYAPARVAANI_DATA_DIR", str(INSTANCE_DIR)))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "vyaparvaani.db"
def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")
# ---------------- AI CONFIGURATION ----------------

load_dotenv(BASE_DIR / ".env")
app.secret_key = os.getenv("SECRET_KEY", "")

if not app.secret_key:
    raise RuntimeError("SECRET_KEY is missing from the .env file.")

app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=False
)

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-6-luna").strip()

ai_client = (
    OpenAI(api_key=OPENAI_API_KEY)
    if OPENAI_API_KEY
    else None
)

# ---------------- DATABASE ----------------

def now():
    """Return a local ISO timestamp for database records."""
    return datetime.now().astimezone().isoformat(timespec="seconds")


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS business_profiles (
                owner_id INTEGER PRIMARY KEY,
                owner_name TEXT NOT NULL,
                business_name TEXT NOT NULL,
                business_type TEXT NOT NULL,
                preferred_language TEXT NOT NULL DEFAULT 'English',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT DEFAULT 'General',
                amount REAL NOT NULL,
                created_at TEXT NOT NULL,
                owner_id INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS credit_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                customer TEXT NOT NULL,
                action TEXT NOT NULL,
                amount REAL NOT NULL,
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                owner_id INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 0,
                low_stock INTEGER NOT NULL DEFAULT 5,
                unit_price REAL NOT NULL DEFAULT 0,
                owner_id INTEGER NOT NULL DEFAULT 0,
                UNIQUE(owner_id, name)
            );

            CREATE TABLE IF NOT EXISTS business_profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                owner_name TEXT NOT NULL,
                business_name TEXT NOT NULL,
                business_type TEXT NOT NULL,
                preferred_language TEXT NOT NULL DEFAULT 'English',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        """)

        # Migrate existing transaction and credit tables.
        for table in ("transactions", "credit_entries"):
            columns = {
                row["name"]
                for row in db.execute(
                    f"PRAGMA table_info({table})"
                ).fetchall()
            }

            if "owner_id" not in columns:
                db.execute(
                    f"ALTER TABLE {table} "
                    "ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 0"
                )

        # Rebuild old inventory table to allow the same
        # product name in different owner accounts.
        product_columns = {
            row["name"]
            for row in db.execute(
                "PRAGMA table_info(products)"
            ).fetchall()
        }

        if "owner_id" not in product_columns:
            db.execute(
                "ALTER TABLE products "
                "RENAME TO products_before_owner_migration"
            )

            db.execute("""
                CREATE TABLE products (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    quantity INTEGER NOT NULL DEFAULT 0,
                    low_stock INTEGER NOT NULL DEFAULT 5,
                    unit_price REAL NOT NULL DEFAULT 0,
                    owner_id INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(owner_id, name)
                )
            """)

            db.execute("""
                INSERT INTO products
                    (id, name, quantity, low_stock, unit_price, owner_id)
                SELECT id, name, quantity, low_stock, unit_price, 0
                FROM products_before_owner_migration
            """)

            db.execute("DROP TABLE products_before_owner_migration")

        db.execute("""
            CREATE INDEX IF NOT EXISTS idx_transactions_owner
            ON transactions(owner_id)
        """)

        db.execute("""
            CREATE INDEX IF NOT EXISTS idx_credit_owner
            ON credit_entries(owner_id)
        """)

        db.execute("""
            CREATE INDEX IF NOT EXISTS idx_products_owner
            ON products(owner_id)
        """)


def migrate_legacy_data(db, owner_id):
    # Preserve and transfer the original business profile.
    profile = db.execute(
        "SELECT * FROM business_profile WHERE id = 1"
    ).fetchone()

    if profile:
        db.execute("""
            INSERT OR IGNORE INTO business_profiles (
                owner_id,
                owner_name,
                business_name,
                business_type,
                preferred_language,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            owner_id,
            profile["owner_name"],
            profile["business_name"],
            profile["business_type"],
            profile["preferred_language"],
            profile["created_at"],
            profile["updated_at"]
        ))

    # Assign all old unclaimed records to the first account.
    for table in ("transactions", "credit_entries", "products"):
        db.execute(
            f"UPDATE {table} SET owner_id = ? WHERE owner_id = 0",
            (owner_id,)
        )


def login_required(func):
    @wraps(func)
    def wrapper(*args, **kwargs):
        if not session.get("user_id"):
            if request.path.startswith("/api/"):
                return jsonify({
                    "success": False,
                    "message": "Please log in to continue."
                }), 401

            return redirect(url_for("login"))

        return func(*args, **kwargs)

    return wrapper



# ---------------- OWNER PROFILE ----------------

@app.route("/api/profile", methods=["GET", "POST"])
@login_required
def business_profile():
    owner_id = session["user_id"]

    if request.method == "GET":
        with get_db() as db:
            profile = db.execute("""
                SELECT *
                FROM business_profiles
                WHERE owner_id = ?
            """, (owner_id,)).fetchone()

        return jsonify({
            "exists": profile is not None,
            "profile": dict(profile) if profile else None,
            "email": session.get("user_email", "")
        })

    data = request.get_json(silent=True) or {}

    owner_name = str(data.get("owner_name", "")).strip()
    business_name = str(data.get("business_name", "")).strip()
    business_type = str(data.get("business_type", "")).strip()
    preferred_language = str(
        data.get("preferred_language", "English")
    ).strip()

    if not owner_name or not business_name or not business_type:
        return jsonify({
            "error": "Please complete all required details."
        }), 400

    if preferred_language not in ("English", "Kannada", "Hindi"):
        return jsonify({"error": "Invalid language."}), 400

    timestamp = now()

    with get_db() as db:
        db.execute("""
            INSERT INTO business_profiles (
                owner_id, owner_name, business_name, business_type,
                preferred_language, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_id) DO UPDATE SET
                owner_name = excluded.owner_name,
                business_name = excluded.business_name,
                business_type = excluded.business_type,
                preferred_language = excluded.preferred_language,
                updated_at = excluded.updated_at
        """, (
            owner_id,
            owner_name,
            business_name,
            business_type,
            preferred_language,
            timestamp,
            timestamp
        ))

    return jsonify({
        "success": True,
        "message": "Owner profile saved successfully."
    })

# ---------------- MAIN PAGE ----------------
# ---------------- AUTHENTICATION ----------------

@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "GET":
        if session.get("user_id"):
            return redirect(url_for("home"))
        return render_template("auth.html", mode="register")

    data = request.get_json(silent=True) or {}

    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not email or not password:
        return jsonify({
            "success": False,
            "message": "Email and password are required."
        }), 400

    if len(password) < 8:
        return jsonify({
            "success": False,
            "message": "Password must contain at least 8 characters."
        }), 400

    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return jsonify({
            "success": False,
            "message": "Enter a valid email address."
        }), 400

    with get_db() as db:
        existing = db.execute(
            "SELECT id FROM users WHERE email = ?",
            (email,)
        ).fetchone()

        if existing:
            return jsonify({
                "success": False,
                "message": "An account with this email already exists."
            }), 409

        cursor = db.execute("""
            INSERT INTO users (email, password_hash, created_at)
            VALUES (?, ?, ?)
        """, (
            email,
            generate_password_hash(password),
            now()
        ))

        user_id = cursor.lastrowid

        # Transfer old business data only to the first account.
        user_count = db.execute(
            "SELECT COUNT(*) FROM users"
        ).fetchone()[0]

        if user_count == 1:
            migrate_legacy_data(db, user_id)

    session.clear()
    session["user_id"] = user_id
    session["user_email"] = email

    return jsonify({
        "success": True,
        "message": "Account created successfully.",
        "redirect": url_for("home")
    })


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        if session.get("user_id"):
            return redirect(url_for("home"))
        return render_template("auth.html", mode="login")

    data = request.get_json(silent=True) or {}

    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    with get_db() as db:
        user = db.execute(
            "SELECT * FROM users WHERE email = ?",
            (email,)
        ).fetchone()

    if not user or not check_password_hash(
        user["password_hash"], password
    ):
        return jsonify({
            "success": False,
            "message": "Invalid email or password."
        }), 401

    session.clear()
    session["user_id"] = user["id"]
    session["user_email"] = user["email"]

    return jsonify({
        "success": True,
        "message": "Login successful.",
        "redirect": url_for("home")
    })


@app.route("/logout", methods=["POST"])
@login_required
def logout():
    session.clear()
    return jsonify({
        "success": True,
        "redirect": url_for("login")
    })
@app.route("/")
@login_required
def home():
    return render_template("index.html")



@app.route("/api/health")
def health():
    return jsonify({
        "status": "running",
        "application": "VyaparVaani"
    })


# ---------------- DASHBOARD ----------------

@app.route("/api/dashboard")
@login_required
def dashboard():
    owner_id = session["user_id"]
    today = date.today().isoformat()

    with get_db() as db:
        sales = db.execute("""
            SELECT COALESCE(SUM(amount), 0)
            FROM transactions
            WHERE owner_id = ?
            AND kind = 'sale'
            AND substr(created_at, 1, 10) = ?
        """, (owner_id, today)).fetchone()[0]

        expenses = db.execute("""
            SELECT COALESCE(SUM(amount), 0)
            FROM transactions
            WHERE owner_id = ?
            AND kind = 'expense'
            AND substr(created_at, 1, 10) = ?
        """, (owner_id, today)).fetchone()[0]

        credit = db.execute("""
            SELECT COALESCE(SUM(
                CASE
                    WHEN action = 'given' THEN amount
                    WHEN action = 'received' THEN -amount
                    ELSE 0
                END
            ), 0)
            FROM credit_entries
            WHERE owner_id = ?
        """, (owner_id,)).fetchone()[0]

        products = db.execute("""
            SELECT COUNT(*)
            FROM products
            WHERE owner_id = ?
        """, (owner_id,)).fetchone()[0]

        low_stock = db.execute("""
            SELECT COUNT(*)
            FROM products
            WHERE owner_id = ?
            AND quantity <= low_stock
        """, (owner_id,)).fetchone()[0]

    return jsonify({
        "today_sales": round(sales, 2),
        "today_expenses": round(expenses, 2),
        "estimated_profit": round(sales - expenses, 2),
        "pending_credit": round(credit, 2),
        "total_products": products,
        "low_stock_count": low_stock
    })
# ---------------- SALES AND EXPENSES ----------------

@app.route("/api/transactions", methods=["GET", "POST"])
@login_required
def transactions():
    owner_id = session["user_id"]

    if request.method == "POST":
        data = request.get_json(silent=True) or {}

        kind = str(data.get("kind", "")).lower()
        description = str(data.get("description", "")).strip()
        category = str(data.get("category", "General")).strip()

        try:
            amount = float(data.get("amount", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Enter a valid amount"}), 400

        if kind not in ("sale", "expense"):
            return jsonify({"error": "Type must be sale or expense"}), 400

        if not description or amount <= 0:
            return jsonify({
                "error": "Description and positive amount required"
            }), 400

        with get_db() as db:
            cursor = db.execute("""
                INSERT INTO transactions
                (kind, description, category, amount, created_at, owner_id)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                kind, description, category, amount, now(), owner_id
            ))

            new_id = cursor.lastrowid

        return jsonify({
            "message": "Transaction saved",
            "id": new_id
        }), 201

    with get_db() as db:
        rows = db.execute("""
            SELECT * FROM transactions
            WHERE owner_id = ?
            ORDER BY id DESC
            LIMIT 100
        """, (owner_id,)).fetchall()

    return jsonify([dict(row) for row in rows])

# ---------------- UDHAR / CUSTOMER CREDIT ----------------

@app.route("/api/credit", methods=["GET", "POST"])
@login_required
def credit():
    owner_id = session["user_id"]

    if request.method == "POST":
        data = request.get_json(silent=True) or {}

        customer = str(data.get("customer", "")).strip()
        action = str(data.get("action", "")).lower()
        note = str(data.get("note", "")).strip()

        try:
            amount = float(data.get("amount", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Enter a valid amount"}), 400

        if not customer or amount <= 0:
            return jsonify({
                "error": "Customer name and positive amount are required"
            }), 400

        if action not in ("given", "received"):
            return jsonify({"error": "Invalid credit action"}), 400

        with get_db() as db:
            cursor = db.execute("""
                INSERT INTO credit_entries
                (customer, action, amount, note, created_at, owner_id)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                customer, action, amount, note, now(), owner_id
            ))

        return jsonify({
            "message": "Customer credit entry saved",
            "id": cursor.lastrowid
        }), 201

    with get_db() as db:
        rows = db.execute("""
            SELECT
                customer,
                SUM(
                    CASE
                        WHEN action = 'given' THEN amount
                        WHEN action = 'received' THEN -amount
                        ELSE 0
                    END
                ) AS balance
            FROM credit_entries
            WHERE owner_id = ?
            GROUP BY customer
            ORDER BY customer
        """, (owner_id,)).fetchall()

    return jsonify([dict(row) for row in rows])
# ---------------- INVENTORY ----------------

@app.route("/api/products", methods=["GET", "POST"])
@login_required
def products():
    owner_id = session["user_id"]

    if request.method == "POST":
        data = request.get_json(silent=True) or {}

        name = str(data.get("name", "")).strip()

        try:
            quantity = int(data.get("quantity", 0))
            low_stock = int(data.get("low_stock", 5))
            unit_price = float(data.get("unit_price", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Enter valid product values"}), 400

        if not name or quantity < 0 or low_stock < 0 or unit_price < 0:
            return jsonify({"error": "Invalid product details"}), 400

        try:
            with get_db() as db:
                cursor = db.execute("""
                    INSERT INTO products
                    (name, quantity, low_stock, unit_price, owner_id)
                    VALUES (?, ?, ?, ?, ?)
                """, (name, quantity, low_stock, unit_price, owner_id))

                new_id = cursor.lastrowid

        except sqlite3.IntegrityError:
            return jsonify({"error": "That product already exists"}), 409

        return jsonify({
            "message": "Product added",
            "id": new_id
        }), 201

    with get_db() as db:
        rows = db.execute("""
            SELECT * FROM products
            WHERE owner_id = ?
            ORDER BY name
        """, (owner_id,)).fetchall()

    return jsonify([dict(row) for row in rows])


@app.route("/api/products/<int:product_id>/adjust", methods=["POST"])
@login_required
def adjust_stock(product_id):
    owner_id = session["user_id"]
    data = request.get_json(silent=True) or {}

    try:
        change = int(data.get("change", 0))
    except (TypeError, ValueError):
        return jsonify({"error": "Enter a valid stock change"}), 400

    with get_db() as db:
        product = db.execute(
            """
            SELECT * FROM products
            WHERE id = ? AND owner_id = ?
            """,
            (product_id, owner_id)
        ).fetchone()

        if product is None:
            return jsonify({"error": "Product not found"}), 404

        new_quantity = product["quantity"] + change

        if new_quantity < 0:
            return jsonify({"error": "Stock cannot become negative"}), 400

        db.execute("""
            UPDATE products
            SET quantity = ?
            WHERE id = ? AND owner_id = ?
        """, (new_quantity, product_id, owner_id))

    return jsonify({
        "message": "Stock updated",
        "quantity": new_quantity
    })
# ---------------- VOICE COMMAND INTERPRETATION ----------------


def interpret_with_ai(command):
    """Interpret a business command and return a structured dictionary."""
    if ai_client is None:
        raise RuntimeError("OpenAI client is not configured")

    system_prompt = """
You convert business voice commands into JSON only. Supported actions are:
- sale: a sale or money received for sales
- expense: a purchase or money spent
- credit_given: credit given to a customer (customer and amount)
- credit_received: credit/payment received from a customer (customer and amount)
- inventory_increase: add stock of an existing product (product and quantity)
- inventory_decrease: reduce stock of an existing product (product and quantity)
- product_add: add a new inventory product (product, quantity, and unit_price)
- unknown: not one of the supported actions

Return JSON with keys:
- action
- amount (for sale, expense, or credit actions)
- customer (for credit actions, if mentioned)
- product (for inventory/product actions)
- quantity (for inventory/product actions)
- unit_price (for product_add)
- clarification (required for unknown)

Do not include markdown or extra text. Use 0 for an omitted unit price only when
appropriate. All amounts and quantities must be positive numbers.
"""

    response = ai_client.chat.completions.create(
        model=OPENAI_MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": system_prompt.strip()},
            {"role": "user", "content": command}
        ]
    )

    content = response.choices[0].message.content
    if not content:
        raise ValueError("AI returned an empty response")

    parsed = json.loads(content)
    if not isinstance(parsed, dict):
        raise ValueError("AI response must be a JSON object")

    action = str(parsed.get("action") or "unknown").strip().lower()
    allowed_actions = {
        "sale", "expense", "credit_given", "credit_received",
        "inventory_increase", "inventory_decrease", "product_add",
        "unknown"
    }
    if action not in allowed_actions:
        action = "unknown"

    result = {"action": action}

    if action in ("sale", "expense", "credit_given", "credit_received"):
        amount = parsed.get("amount")
        if isinstance(amount, str):
            amount = float(amount.replace(",", "").replace("₹", "").strip())
        result["amount"] = amount

        if action.startswith("credit_"):
            result["customer"] = str(parsed.get("customer") or "").strip()

    elif action in ("inventory_increase", "inventory_decrease"):
        result["product"] = str(parsed.get("product") or "").strip()
        quantity = parsed.get("quantity")
        if isinstance(quantity, str):
            quantity = int(float(quantity.replace(",", "").strip()))
        result["quantity"] = quantity

    elif action == "product_add":
        result["product"] = str(parsed.get("product") or "").strip()
        quantity = parsed.get("quantity")
        if isinstance(quantity, str):
            quantity = int(float(quantity.replace(",", "").strip()))
        result["quantity"] = quantity

        unit_price = parsed.get("unit_price", 0)
        if isinstance(unit_price, str):
            unit_price = float(
                unit_price.replace(",", "").replace("₹", "").strip()
            )
        result["unit_price"] = unit_price

    else:
        result["clarification"] = str(
            parsed.get("clarification") or ""
        ).strip()

    return result


@app.route("/api/voice/interpret", methods=["POST"])
@login_required
def interpret_voice():

    data = request.get_json(silent=True) or {}
    command = str(data.get("text", "")).strip()

    if not command:
        return jsonify({
            "understood": False,
            "message": "Please speak or type a business command."
        })

    # --------------------------------------
    # 1. AI INTERPRETATION
    # --------------------------------------

    if ai_client is not None:
        try:
            ai_data = interpret_with_ai(command)

            if not isinstance(ai_data, dict):
                raise ValueError("Invalid AI response.")

            action = ai_data.get("action", "unknown")

            if action == "unknown":
                return jsonify({
                    "understood": False,
                    "message": ai_data.get("clarification")
                    or "Please clarify your business command."
                })

            result = {
                "understood": True,
                "type": action,
                "description": command,
                "confirmation_required": True
            }

            # Sales, expenses and Udhaar
            if action in (
                "sale", "expense",
                "credit_given", "credit_received"
            ):
                amount = ai_data.get("amount")

                if (
                    isinstance(amount, bool)
                    or not isinstance(amount, (int, float))
                    or amount <= 0
                ):
                    return jsonify({
                        "understood": False,
                        "message": "Please clarify the transaction amount."
                    })

                result["amount"] = float(amount)

                if action.startswith("credit_"):
                    result["customer"] = (
                        ai_data.get("customer") or ""
                    ).strip()

            # Existing inventory stock
            elif action in (
                "inventory_increase",
                "inventory_decrease"
            ):
                product_name = str(
                    ai_data.get("product") or ""
                ).strip()

                quantity = ai_data.get("quantity")

                if (
                    not product_name
                    or isinstance(quantity, bool)
                    or not isinstance(quantity, int)
                    or quantity <= 0
                ):
                    return jsonify({
                        "understood": False,
                        "message": "Please clarify the product and quantity."
                    })

                with get_db() as db:
                    product = db.execute(
                        """
                        SELECT name FROM products
                        WHERE name = ? COLLATE NOCASE
                        """,
                        (product_name,)
                    ).fetchone()

                if product is None:
                    return jsonify({
                        "understood": False,
                        "message": (
                            f"{product_name} was not found in inventory. "
                            "Please check the product name."
                        )
                    })

                result["product"] = product["name"]
                result["quantity"] = quantity

            # New product
            elif action == "product_add":
                product_name = str(
                    ai_data.get("product") or ""
                ).strip()

                quantity = ai_data.get("quantity")
                unit_price = ai_data.get("unit_price")

                if (
                    not product_name
                    or isinstance(quantity, bool)
                    or not isinstance(quantity, int)
                    or quantity <= 0
                    or isinstance(unit_price, bool)
                    or not isinstance(unit_price, (int, float))
                    or unit_price < 0
                ):
                    return jsonify({
                        "understood": False,
                        "message": (
                            "Please provide a valid product name, "
                            "quantity and price."
                        )
                    })

                with get_db() as db:
                    existing = db.execute(
                        """
                        SELECT id FROM products
                        WHERE name = ? COLLATE NOCASE
                        """,
                        (product_name,)
                    ).fetchone()

                if existing:
                    return jsonify({
                        "understood": False,
                        "message": (
                            "This product already exists. "
                            "Use an inventory increase command."
                        )
                    })

                result["product"] = product_name
                result["quantity"] = quantity
                result["unit_price"] = float(unit_price)

            else:
                return jsonify({
                    "understood": False,
                    "message": "Unsupported business action."
                })

            return jsonify(result)

        except Exception:
            app.logger.exception(
                "AI interpretation failed. Trying local interpreter."
            )

    # --------------------------------------
    # 2. LOCAL FALLBACK
    # --------------------------------------

    digit_map = str.maketrans(
        "०१२३४५६७८९೦೧೨೩೪೫೬೭೮೯",
        "01234567890123456789"
    )

    normalized = command.translate(digit_map)
    text = normalized.lower()

    # New product command
    new_product = re.search(
        r"\b(?:add|create)\s+(?:a\s+)?new\s+product\s+"
        r"(.+?)\s+(?:with|having)\s+(\d+)\s+"
        r"(?:units?|items?|pieces?)\s+(?:at|for)\s*"
        r"(?:₹\s*)?([\d,]+(?:\.\d{1,2})?)\s*"
        r"(?:rupees?\s*)?(?:each|per\s+unit)?\b",
        normalized,
        re.IGNORECASE
    )

    if new_product:
        product_name = new_product.group(1).strip(" ,.!?")
        quantity = int(new_product.group(2))
        unit_price = float(new_product.group(3).replace(",", ""))

        return jsonify({
            "understood": True,
            "type": "product_add",
            "product": product_name,
            "quantity": quantity,
            "unit_price": unit_price,
            "confirmation_required": True
        })

    # Existing product stock commands
    stock_patterns = [
        (
            "inventory_increase",
            r"\b(?:increase|add)\s+(?P<product>.+?)\s+"
            r"stock\s+by\s+(?P<quantity>\d+)\b"
        ),
        (
            "inventory_increase",
            r"\b(?:increase|add)\s+stock\s+of\s+"
            r"(?P<product>.+?)\s+by\s+(?P<quantity>\d+)\b"
        ),
        (
            "inventory_decrease",
            r"\b(?:reduce|decrease|remove)\s+(?P<product>.+?)\s+"
            r"stock\s+by\s+(?P<quantity>\d+)\b"
        ),
        (
            "inventory_decrease",
            r"\b(?:reduce|decrease|remove)\s+stock\s+of\s+"
            r"(?P<product>.+?)\s+by\s+(?P<quantity>\d+)\b"
        ),
        (
            "inventory_increase",
            r"\badd\s+(?P<quantity>\d+)\s+"
            r"(?P<product>.+?)\s+(?:to|into)\s+"
            r"(?:the\s+)?(?:inventory|stock)\b"
        )
    ]

    for action_type, pattern in stock_patterns:
        match = re.search(pattern, normalized, re.IGNORECASE)

        if match:
            product_name = match.group("product").strip(" ,.!?")
            quantity = int(match.group("quantity"))

            return jsonify({
                "understood": True,
                "type": action_type,
                "product": product_name,
                "quantity": quantity,
                "confirmation_required": True
            })

    # Financial transaction amount
    amount_match = re.search(
        r"(?<!\w)(?:₹\s*)?(\d[\d,]*(?:\.\d{1,2})?)(?!\w)",
        text
    )

    if not amount_match:
        return jsonify({
            "understood": False,
            "message": (
                "I could not identify an amount or quantity. "
                "Please explain your command."
            )
        })

    amount = float(amount_match.group(1).replace(",", ""))

    if amount <= 0:
        return jsonify({
            "understood": False,
            "message": "Please provide an amount greater than zero."
        })

    credit_received = [
        "paid back", "repaid", "returned", "got back"
    ]

    credit_given = [
        "owes me", "borrowed", "loan given", "gave a loan"
    ]

    sales_words = ["sold", "sale", "sales"]

    expense_words = [
        "spent", "expense", "purchased", "bought"
    ]

    if any(word in text for word in credit_received):
        action_type = "credit_received"

    elif any(word in text for word in credit_given):
        action_type = "credit_given"

    elif any(word in text for word in sales_words):
        action_type = "sale"

    elif any(word in text for word in expense_words):
        action_type = "expense"

    else:
        return jsonify({
            "understood": False,
            "message": (
                "I could not identify the action. "
                "Try explaining what happened in your business."
            )
        })

    return jsonify({
        "understood": True,
        "type": action_type,
        "amount": amount,
        "description": command,
        "confirmation_required": True
    })



# ---------------- START APPLICATION ----------------
@app.route("/records")
@login_required
def records_page():
    db = get_db()

    owner_id = session["user_id"]

    transactions = db.execute("""
        SELECT id, kind, description, category, amount, created_at
        FROM transactions
        WHERE owner_id = ?
        ORDER BY created_at DESC
    """, (owner_id,)).fetchall()

    credits = db.execute("""
        SELECT id, customer, action, amount, note, created_at
        FROM credit_entries
        WHERE owner_id = ?
        ORDER BY created_at DESC
    """, (owner_id,)).fetchall()

    products = db.execute("""
        SELECT id, name, quantity, low_stock, unit_price
        FROM products
        WHERE owner_id = ?
        ORDER BY name
    """, (owner_id,)).fetchall()

    db.close()

    return render_template(
        "records.html",
        transactions=transactions,
        credits=credits,
        products=products
    )

# ---------------- START APPLICATION ----------------

if __name__ == "__main__":
    init_db()
    print("VyaparVaani database ready.")
    print("Open http://127.0.0.1:5000 in your browser.")

    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False
    )

    