from datetime import datetime, timedelta, timezone

from .models import Customer, InventoryMovement, Product, Shop, Transaction, TransactionItem, User
from .security import hash_password


def seed_demo(db):
    shop = db.query(Shop).filter(Shop.name == "Demo Kirana Store").first()
    if shop:
        return shop
    shop = Shop(name="Demo Kirana Store", default_credit_limit=50000)
    db.add(shop)
    db.flush()
    db.add(User(shop_id=shop.id, name="Demo Owner", email="owner@demo.local",
                password_hash=hash_password("Demo123!"), role="owner"))
    customers = [
        ("Ramesh Kirana", "9876543210", 42000, 50000),
        ("Sita General Store", "9876543211", 12500, 40000),
        ("Mohan Traders", "9876543212", 8700, 30000),
        ("Lakshmi Stores", "9876543213", 22000, 50000),
        ("Aarav Mini Mart", "9876543214", 3500, 25000),
        ("Kavita Provision", "9876543215", 18400, 35000),
    ]
    db.add_all([Customer(shop_id=shop.id, name=n, phone=p, balance=b, credit_limit=c) for n, p, b, c in customers])
    products = [
        ("Fortune Oil", "tins", 45, 1800),                 ("Aashirvaad Atta", "bags", 80, 450),
        ("Tata Salt", "packs", 120, 25), ("Amul Gold Milk", "packets", 60, 34),
        ("Parle-G Biscuits", "packs", 150, 10), ("Toor Dal", "kg", 40, 140),
        ("Basmati Rice", "kg", 55, 120), ("Surf Excel", "packs", 35, 115),
        ("Maggi Noodles", "packs", 100, 14), ("Coca-Cola", "bottles", 48, 40),
        ("Britannia Bread", "loaves", 25, 45),
    ]
    db.add_all([Product(shop_id=shop.id, name=n, unit=u, stock=s, unit_price=price) for n, u, s, price in products])
    db.commit()
    owner = db.query(User).filter(User.shop_id == shop.id, User.role == "owner").first()
    mohan = db.query(Customer).filter(Customer.shop_id == shop.id, Customer.name == "Mohan Traders").first()
    atta = db.query(Product).filter(Product.shop_id == shop.id, Product.name == "Aashirvaad Atta").first()
    salt = db.query(Product).filter(Product.shop_id == shop.id, Product.name == "Tata Salt").first()
    sale = Transaction(shop_id=shop.id, customer_id=mohan.id, user_id=owner.id, idempotency_key="demo-history-001",
                       total=1000, previous_balance=7700, new_balance=8700, created_at=datetime.now(timezone.utc) - timedelta(days=1))
    db.add(sale)
    db.flush()
    db.add_all([
        TransactionItem(transaction_id=sale.id, product_id=atta.id, product_name=atta.name, quantity=2, unit_price=450, subtotal=900),
        TransactionItem(transaction_id=sale.id, product_id=salt.id, product_name=salt.name, quantity=4, unit_price=25, subtotal=100),
        InventoryMovement(shop_id=shop.id, product_id=atta.id, transaction_id=sale.id, user_id=owner.id, quantity_delta=-2, reason="sale"),
        InventoryMovement(shop_id=shop.id, product_id=salt.id, transaction_id=sale.id, user_id=owner.id, quantity_delta=-4, reason="sale"),
    ])
    db.commit()
    return shop
