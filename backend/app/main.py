import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from .database import Base, engine, get_db, SessionLocal
from .models import Approval, Customer, Product, Shop, Transaction, TransactionItem, User
from .schemas import AgentCommandIn, CustomerIn, LoginRequest, OrderIn, ProductIn, RegisterRequest
from .security import create_access_token, current_user, hash_password, owner_only, verify_password
from .services import (approval_json, decide_approval, find_customer, find_product, order_result,
                      parse_demo_command, product_json, customer_json, tool_logs)


@asynccontextmanager
async def lifespan(_app):
    initialize()
    yield


app = FastAPI(title="VaniKhata API", version="1.0.0", lifespan=lifespan)
origins = [origin.strip().rstrip("/") for origin in os.getenv("CORS_ORIGINS", "*").split(",") if origin.strip()] or ["*"]
# Auth uses Bearer tokens (no cookies), so credentials are not needed and "*" is safe as a default.
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials="*" not in origins, allow_methods=["*"], allow_headers=["*"])


class Connections:
    def __init__(self):
        self.shops: dict[int, set[WebSocket]] = {}

    async def connect(self, shop_id: int, ws: WebSocket):
        await ws.accept()
        self.shops.setdefault(shop_id, set()).add(ws)

    def disconnect(self, shop_id: int, ws: WebSocket):
        self.shops.get(shop_id, set()).discard(ws)

    async def publish(self, shop_id: int, event: dict):
        dead = []
        for ws in list(self.shops.get(shop_id, set())):
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(shop_id, ws)


connections = Connections()


def initialize():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        from .seed import seed_demo
        seed_demo(db)
    except Exception:
        # A seeding failure (e.g. two workers racing) must not take the whole API down.
        db.rollback()
        logging.getLogger("vanikhata").exception("Demo seed failed")
    finally:
        db.close()


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected", "demo_mode": os.getenv("DEMO_MODE", "true").lower() == "true",
            "gemini_configured": bool(os.getenv("GEMINI_API_KEY"))}


@app.post("/api/auth/register")
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=422, detail="Enter a valid email address")
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    shop = Shop(name=payload.shop_name.strip(), default_credit_limit=50000)
    db.add(shop)
    db.flush()
    user = User(shop_id=shop.id, name=payload.name.strip(), email=email,
                password_hash=hash_password(payload.password), role="owner")
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"access_token": create_access_token(user), "token_type": "bearer",
            "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role, "shop_id": user.shop_id, "shop_name": shop.name}}


@app.post("/api/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.strip().lower(), User.active.is_(True)).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    shop = db.query(Shop).filter(Shop.id == user.shop_id).first()
    return {"access_token": create_access_token(user), "token_type": "bearer",
            "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role, "shop_id": user.shop_id, "shop_name": shop.name}}


@app.get("/api/auth/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    shop = db.query(Shop).filter(Shop.id == user.shop_id).first()
    return {"id": user.id, "name": user.name, "email": user.email, "role": user.role, "shop_id": user.shop_id, "shop_name": shop.name}


@app.get("/api/dashboard/stats")
def dashboard_stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    customers = db.query(Customer).filter(Customer.shop_id == user.shop_id)
    products = db.query(Product).filter(Product.shop_id == user.shop_id)
    transactions = db.query(Transaction).filter(Transaction.shop_id == user.shop_id)
    today = datetime.now(timezone.utc).date()
    todays = [row for row in transactions.order_by(Transaction.id.desc()).all() if row.created_at.date() == today]
    recent = transactions.order_by(Transaction.id.desc()).limit(8).all()
    return {"customer_count": customers.count(), "outstanding": customers.with_entities(func.coalesce(func.sum(Customer.balance), 0)).scalar(),
            "product_count": products.count(), "today_count": len(todays),
            "pending_approvals": db.query(Approval).filter(Approval.shop_id == user.shop_id, Approval.status == "pending").count(),
            "recent_transactions": [transaction_json(db, row) for row in recent]}


def transaction_json(db: Session, row: Transaction):
    customer = db.query(Customer).filter(Customer.id == row.customer_id, Customer.shop_id == row.shop_id).first()
    items = db.query(TransactionItem).filter(TransactionItem.transaction_id == row.id).all()
    return {"id": row.id, "customer": customer.name if customer else "Unknown", "total": row.total,
            "previous_balance": row.previous_balance, "new_balance": row.new_balance, "status": row.status,
            "created_at": row.created_at.isoformat(), "items": [{"product": i.product_name, "quantity": i.quantity, "unit_price": i.unit_price, "subtotal": i.subtotal} for i in items]}


@app.get("/api/customers")
def customers(search: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(Customer).filter(Customer.shop_id == user.shop_id)
    if search.strip():
        query = query.filter(Customer.name.ilike(f"%{search.strip()}%"))
    return [customer_json(row) for row in query.order_by(Customer.name).all()]


@app.post("/api/customers", status_code=201)
def add_customer(payload: CustomerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(Customer).filter(Customer.shop_id == user.shop_id, Customer.name.ilike(payload.name.strip())).first():
        raise HTTPException(status_code=409, detail="Customer already exists")
    row = Customer(shop_id=user.shop_id, **payload.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return customer_json(row)


@app.put("/api/customers/{customer_id}")
def edit_customer(customer_id: int, payload: CustomerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.query(Customer).filter(Customer.id == customer_id, Customer.shop_id == user.shop_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Customer not found")
    for key, value in payload.model_dump().items():
        setattr(row, key, value)
    db.commit()
    return customer_json(row)


@app.get("/api/products")
def products(search: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(Product).filter(Product.shop_id == user.shop_id)
    if search.strip():
        query = query.filter(Product.name.ilike(f"%{search.strip()}%"))
    return [product_json(row) for row in query.order_by(Product.name).all()]


@app.post("/api/products", status_code=201)
def add_product(payload: ProductIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(Product).filter(Product.shop_id == user.shop_id, Product.name.ilike(payload.name.strip())).first():
        raise HTTPException(status_code=409, detail="Product already exists")
    row = Product(shop_id=user.shop_id, **payload.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return product_json(row)


@app.put("/api/products/{product_id}")
def edit_product(product_id: int, payload: ProductIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.query(Product).filter(Product.id == product_id, Product.shop_id == user.shop_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Product not found")
    for key, value in payload.model_dump().items():
        setattr(row, key, value)
    db.commit()
    return product_json(row)


@app.delete("/api/products/{product_id}")
def delete_product(product_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.query(Product).filter(Product.id == product_id, Product.shop_id == user.shop_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Product not found")
    try:
        db.delete(row)
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(status_code=409, detail="Product is referenced by transaction history and cannot be deleted")
    return {"deleted": True}


@app.get("/api/transactions")
def transactions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(Transaction).filter(Transaction.shop_id == user.shop_id).order_by(Transaction.id.desc()).limit(100).all()
    return [transaction_json(db, row) for row in rows]


@app.post("/api/transactions")
async def create_transaction(payload: OrderIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    result = order_result(db, user, payload.customer_name, payload.product_name, payload.quantity, payload.idempotency_key, payload.confirmed)
    await connections.publish(user.shop_id, {"type": "transaction_update", "data": result})
    return result


@app.get("/api/approvals")
def approvals(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(Approval).filter(Approval.shop_id == user.shop_id).order_by(Approval.id.desc()).limit(100).all()
    return [approval_json(db, row) | {"id": row.id, "created_at": row.created_at.isoformat()} for row in rows]


@app.post("/api/approvals/{approval_id}/approve")
async def approve(approval_id: int, user: User = Depends(owner_only), db: Session = Depends(get_db)):
    result = decide_approval(db, user, approval_id, True)
    await connections.publish(user.shop_id, {"type": "approval_update", "data": result})
    return result


@app.post("/api/approvals/{approval_id}/reject")
async def reject(approval_id: int, user: User = Depends(owner_only), db: Session = Depends(get_db)):
    result = decide_approval(db, user, approval_id, False)
    await connections.publish(user.shop_id, {"type": "approval_update", "data": result})
    return result


@app.post("/api/agent/command")
async def agent_command(payload: AgentCommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if os.getenv("GEMINI_API_KEY"):
        raise HTTPException(status_code=501, detail="Gemini Live is enabled by credentials, but command parsing is not available in text mode. Use the live voice connection.")
    if os.getenv("DEMO_MODE", "true").lower() != "true":
        raise HTTPException(status_code=503, detail="Gemini is not configured and DEMO_MODE is disabled")
    items = db.query(Product).filter(Product.shop_id == user.shop_id).all()
    parsed = parse_demo_command(payload.command, items)
    result = order_result(db, user, parsed["customer_name"], parsed["product_name"], parsed["quantity"],
                          payload.idempotency_key, payload.confirmed)
    result["mode"] = "demo"
    result["transcript"] = {"original": payload.command, "final_quantity": parsed["quantity"]}
    await connections.publish(user.shop_id, {"type": "agent_update", "data": result})
    return result


@app.get("/api/agent/logs")
def agent_logs(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return tool_logs(db, user)


@app.websocket("/api/ws/dashboard")
async def dashboard_socket(ws: WebSocket, token: str = ""):
    from .security import JWT_ALGORITHM, JWT_SECRET
    import jwt
    from jwt import PyJWTError
    db = SessionLocal()
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user = db.query(User).filter(User.id == int(claims["sub"]), User.shop_id == int(claims["shop"]), User.active.is_(True)).first()
        if not user:
            await ws.close(code=4401)
            return
        shop_id = user.shop_id
    except (PyJWTError, KeyError, ValueError):
        await ws.close(code=4401)
        return
    finally:
        db.close()
    await connections.connect(shop_id, ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        connections.disconnect(shop_id, ws)


@app.websocket("/api/agent/live")
async def gemini_live_socket(ws: WebSocket):
    from .agent.gemini_live import live_endpoint
    await live_endpoint(ws)


from pathlib import Path
from fastapi.staticfiles import StaticFiles

frontend_dist = Path(os.getenv("FRONTEND_DIST", str(Path(__file__).resolve().parents[2] / "frontend" / "dist")))
if frontend_dist.is_dir():
    app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="frontend")
