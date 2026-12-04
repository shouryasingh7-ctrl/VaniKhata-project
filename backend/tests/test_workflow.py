from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

from app.database import Base, get_db
from app.main import app
from app.models import Approval, Customer, Product, Shop, Transaction, User
from app.seed import seed_demo
from app.security import create_access_token, hash_password


@pytest.fixture
def setup(tmp_path):
    db_path = tmp_path / "test.sqlite"
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False, "timeout": 30}, poolclass=NullPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    db = factory()
    shop = seed_demo(db)
    owner = db.query(User).filter(User.shop_id == shop.id, User.role == "owner").first()
    owner_token = create_access_token(owner)
    user_ids = []
    for i in range(10):
        teammate = User(shop_id=shop.id, name=f"Team {i}", email=f"team{i}@demo.local", password_hash=hash_password("TeamPass123"), role="staff")
        db.add(teammate)
        db.flush()
        user_ids.append((teammate.id, create_access_token(teammate)))
    db.commit()
    db.close()

    def override_db():
        session = factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as client:
        yield client, factory, owner_token, user_ids
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()


def demo_command(client, token, key="demo-order-key-001"):
    return client.post("/api/agent/command", headers={"Authorization": f"Bearer {token}"}, json={
        "command": "Ramesh ke khate mein 10 tin oil daal do, nahi ruko, 12 tin.",
        "confirmed": False, "idempotency_key": key,
    })


def test_demo_command_uses_final_quantity_and_approval_is_atomic(setup):
    client, factory, token, _ = setup
    response = demo_command(client, token)
    assert response.status_code == 200
    approval = response.json()
    assert approval["status"] == "pending"
    assert approval["quantity"] == 12
    assert approval["total"] == 21600
    assert approval["new_balance"] == 63600
    assert client.get("/api/products", headers={"Authorization": f"Bearer {token}"}).json()[0]["name"] != ""
    db = factory()
    ramesh = db.query(Customer).filter(Customer.name == "Ramesh Kirana").one()
    oil = db.query(Product).filter(Product.name == "Fortune Oil").one()
    assert (ramesh.balance, oil.stock, db.query(Transaction).count()) == (42000, 45, 1)
    db.close()

    approved = client.post(f"/api/approvals/{approval['id']}/approve", headers={"Authorization": f"Bearer {token}"})
    assert approved.status_code == 200
    assert approved.json()["new_balance"] == 63600
    db = factory()
    ramesh = db.query(Customer).filter(Customer.name == "Ramesh Kirana").one()
    oil = db.query(Product).filter(Product.name == "Fortune Oil").one()
    assert (ramesh.balance, oil.stock) == (63600, 33)
    assert db.query(Transaction).filter(Transaction.idempotency_key == "demo-order-key-001").count() == 1
    db.close()


def test_rejection_does_not_change_stock_or_balance(setup):
    client, factory, token, _ = setup
    approval = demo_command(client, token, "reject-order-key-001").json()
    rejected = client.post(f"/api/approvals/{approval['id']}/reject", headers={"Authorization": f"Bearer {token}"})
    assert rejected.status_code == 200
    db = factory()
    assert db.query(Customer).filter(Customer.name == "Ramesh Kirana").one().balance == 42000
    assert db.query(Product).filter(Product.name == "Fortune Oil").one().stock == 45
    assert db.query(Transaction).filter(Transaction.idempotency_key == "reject-order-key-001").count() == 0
    assert db.query(Approval).filter(Approval.id == approval["id"]).one().status == "rejected"
    db.close()


def test_normal_order_requires_confirmation_and_is_idempotent(setup):
    client, factory, token, _ = setup
    headers = {"Authorization": f"Bearer {token}"}
    order = {"customer_name": "Sita General Store", "product_name": "Tata Salt", "quantity": 2,
             "confirmed": False, "idempotency_key": "normal-order-key1"}
    prepared = client.post("/api/transactions", headers=headers, json=order)
    assert prepared.status_code == 200
    assert prepared.json()["status"] == "confirmation_required"
    db = factory()
    assert db.query(Transaction).filter(Transaction.idempotency_key == order["idempotency_key"]).count() == 0
    db.close()
    order["confirmed"] = True
    first = client.post("/api/transactions", headers=headers, json=order)
    second = client.post("/api/transactions", headers=headers, json=order)
    assert first.json()["status"] == "completed"
    assert first.json()["transaction_id"] == second.json()["transaction_id"]
    db = factory()
    assert db.query(Transaction).filter(Transaction.idempotency_key == order["idempotency_key"]).count() == 1
    assert db.query(Product).filter(Product.name == "Tata Salt").one().stock == 118
    db.close()


def test_insufficient_stock_rejected(setup):
    client, _, token, _ = setup
    response = client.post("/api/transactions", headers={"Authorization": f"Bearer {token}"}, json={
        "customer_name": "Sita General Store", "product_name": "Fortune Oil", "quantity": 46,
        "confirmed": True, "idempotency_key": "stock-order-key1",
    })
    assert response.status_code == 409
    assert "Insufficient stock" in response.json()["detail"]


def test_shop_data_isolation_and_owner_approval_permissions(setup):
    client, factory, token, _ = setup
    approval = demo_command(client, token, "isolated-order-key1").json()
    db = factory()
    other_shop = Shop(name="Private Shop")
    db.add(other_shop); db.flush()
    stranger = User(shop_id=other_shop.id, name="Other Owner", email="other@demo.local",
                    password_hash=hash_password("AnotherPass123"), role="owner")
    staff = db.query(User).filter(User.email == "team0@demo.local").one()
    db.add(stranger); db.commit()
    stranger_token = create_access_token(stranger)
    staff_token = create_access_token(staff)
    db.close()
    stranger_headers = {"Authorization": f"Bearer {stranger_token}"}
    assert client.get("/api/customers", headers=stranger_headers).json() == []
    assert client.post(f"/api/approvals/{approval['id']}/approve", headers=stranger_headers).status_code == 404
    assert client.post(f"/api/approvals/{approval['id']}/approve", headers={"Authorization": f"Bearer {staff_token}"}).status_code == 403


def test_ten_simultaneous_authenticated_clients(setup):
    client, _, _, users = setup

    def dashboard(token):
        with TestClient(app) as independent_client:
            result = independent_client.get("/api/dashboard/stats", headers={"Authorization": f"Bearer {token}"})
            return result.status_code, result.json().get("customer_count")

    with ThreadPoolExecutor(max_workers=10) as pool:
        results = list(pool.map(lambda item: dashboard(item[1]), users))
    assert results == [(200, 6)] * 10


def test_failed_commit_rolls_back_stock_and_balance(setup, monkeypatch):
    _, factory, _, _ = setup
    import app.services as services

    db = factory()
    owner = db.query(User).filter(User.role == "owner").one()
    customer = db.query(Customer).filter(Customer.name == "Sita General Store").one()
    product = db.query(Product).filter(Product.name == "Tata Salt").one()
    before_stock, before_balance = product.stock, customer.balance
    monkeypatch.setattr(services, "audit", lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("simulated write failure")))
    with pytest.raises(RuntimeError, match="simulated write failure"):
        services.commit_order(db, owner, customer, product, 2, "rollback-order-key1", None)
    db.expire_all()
    assert db.query(Product).filter(Product.id == product.id).one().stock == before_stock
    assert db.query(Customer).filter(Customer.id == customer.id).one().balance == before_balance
    assert db.query(Transaction).filter(Transaction.idempotency_key == "rollback-order-key1").count() == 0
    db.close()
