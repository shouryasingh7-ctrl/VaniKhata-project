import re
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.orm import Session

from .models import Approval, AuditLog, Customer, InventoryMovement, Product, Transaction, TransactionItem, User


def audit(db: Session, user: User, action: str, details: str = ""):
    db.add(AuditLog(shop_id=user.shop_id, user_id=user.id, action=action, details=details))
    db.flush()


def find_customer(db: Session, user: User, name: str) -> Customer:
    customer = db.query(Customer).filter(Customer.shop_id == user.shop_id, Customer.name.ilike(name.strip())).first()
    if not customer:
        customer = db.query(Customer).filter(Customer.shop_id == user.shop_id, Customer.name.ilike(f"%{name.strip()}%")).first()
    if not customer:
        raise HTTPException(status_code=404, detail=f"Customer '{name}' was not found")
    return customer


def find_product(db: Session, user: User, name: str) -> Product:
    product = db.query(Product).filter(Product.shop_id == user.shop_id, Product.name.ilike(name.strip())).first()
    if not product:
        product = db.query(Product).filter(Product.shop_id == user.shop_id, Product.name.ilike(f"%{name.strip()}%")).first()
    if not product:
        raise HTTPException(status_code=404, detail=f"Product '{name}' was not found")
    return product


def customer_json(customer: Customer):
    return {"id": customer.id, "name": customer.name, "phone": customer.phone, "balance": customer.balance, "credit_limit": customer.credit_limit}


def product_json(product: Product):
    return {"id": product.id, "name": product.name, "unit": product.unit, "stock": product.stock, "unit_price": product.unit_price}


def order_result(db: Session, user: User, customer_name: str, product_name: str, quantity: int, idempotency_key: str, confirmed: bool = False):
    if quantity <= 0:
        raise HTTPException(status_code=422, detail="Quantity must be greater than zero")
    prior = db.query(Transaction).filter(Transaction.shop_id == user.shop_id, Transaction.idempotency_key == idempotency_key).first()
    if prior:
        customer = db.query(Customer).filter(Customer.id == prior.customer_id, Customer.shop_id == user.shop_id).first()
        return {"status": "completed", "transaction_id": prior.id, "total": prior.total, "new_balance": prior.new_balance, "customer": customer.name}
    existing_approval = db.query(Approval).filter(Approval.shop_id == user.shop_id, Approval.idempotency_key == idempotency_key).first()
    if existing_approval:
        return approval_json(db, existing_approval)

    customer = find_customer(db, user, customer_name)
    product = find_product(db, user, product_name)
    audit(db, user, "lookup_customer", customer.name)
    audit(db, user, "check_inventory", f"{product.name}: requested {quantity}, available {product.stock}")
    if product.stock < quantity:
        audit(db, user, "validate_order_rules", "insufficient stock")
        db.commit()
        raise HTTPException(status_code=409, detail=f"Insufficient stock: {product.stock} {product.unit} available")
    if quantity > 10000:
        raise HTTPException(status_code=422, detail="Quantity is above the allowed maximum")

    total = quantity * product.unit_price
    new_balance = customer.balance + total
    audit(db, user, "validate_order_rules", f"order total {total}; projected balance {new_balance}")
    if new_balance > customer.credit_limit:
        approval = Approval(shop_id=user.shop_id, customer_id=customer.id, product_id=product.id, requested_by=user.id,
                            idempotency_key=idempotency_key, quantity=quantity, unit_price=product.unit_price,
                            total=total, previous_balance=customer.balance, new_balance=new_balance)
        db.add(approval)
        audit(db, user, "request_owner_approval", f"credit limit exceeded: {new_balance} > {customer.credit_limit}")
        db.commit()
        db.refresh(approval)
        return approval_json(db, approval)
    if not confirmed:
        db.commit()
        return {"status": "confirmation_required", "customer": customer.name, "product": product.name,
                "quantity": quantity, "unit": product.unit, "total": total, "previous_balance": customer.balance,
                "new_balance": new_balance, "message": f"{customer.name} ke liye {quantity} {product.unit} {product.name}. Total ₹{total:,}. Kya main transaction confirm kar doon?"}
    return commit_order(db, user, customer, product, quantity, idempotency_key, approval=None)


def commit_order(db: Session, user: User, customer: Customer, product: Product, quantity: int, idempotency_key: str, approval: Approval | None):
    existing = db.query(Transaction).filter(Transaction.shop_id == user.shop_id, Transaction.idempotency_key == idempotency_key).first()
    if existing:
        return {"status": "completed", "transaction_id": existing.id, "total": existing.total, "new_balance": existing.new_balance, "customer": customer.name}
    previous_balance = customer.balance
    total = quantity * product.unit_price
    try:
        stock_result = db.execute(update(Product).where(Product.id == product.id, Product.shop_id == user.shop_id, Product.stock >= quantity).values(stock=Product.stock - quantity))
        if stock_result.rowcount != 1:
            raise HTTPException(status_code=409, detail="Stock changed or is insufficient; refresh inventory and try again")
        balance_result = db.execute(update(Customer).where(Customer.id == customer.id, Customer.shop_id == user.shop_id, Customer.balance == previous_balance).values(balance=Customer.balance + total))
        if balance_result.rowcount != 1:
            raise HTTPException(status_code=409, detail="Customer balance changed; refresh the ledger and try again")
        transaction = Transaction(shop_id=user.shop_id, customer_id=customer.id, user_id=user.id, idempotency_key=idempotency_key,
                                  total=total, previous_balance=previous_balance, new_balance=previous_balance + total, status="completed")
        db.add(transaction)
        db.flush()
        db.add(TransactionItem(transaction_id=transaction.id, product_id=product.id, product_name=product.name,
                               quantity=quantity, unit_price=product.unit_price, subtotal=total))
        db.add(InventoryMovement(shop_id=user.shop_id, product_id=product.id, transaction_id=transaction.id,
                                 user_id=user.id, quantity_delta=-quantity, reason="sale"))
        if approval:
            approval.status = "approved"
            approval.decided_by = user.id
            approval.decided_at = datetime.now(timezone.utc)
            approval.transaction_id = transaction.id
        audit(db, user, "commit_transaction", f"transaction {transaction.id}, total {total}, quantity {quantity}")
        db.commit()
        db.refresh(transaction)
        return {"status": "completed", "transaction_id": transaction.id, "customer": customer.name,
                "product": product.name, "quantity": quantity, "total": total,
                "previous_balance": previous_balance, "new_balance": previous_balance + total,
                "stock_remaining": product.stock - quantity, "message": f"Transaction saved. {customer.name} ka naya balance ₹{previous_balance + total:,} hai."}
    except Exception:
        db.rollback()
        raise


def approval_json(db: Session, approval: Approval):
    customer = db.query(Customer).filter(Customer.id == approval.customer_id, Customer.shop_id == approval.shop_id).first()
    product = db.query(Product).filter(Product.id == approval.product_id, Product.shop_id == approval.shop_id).first()
    return {"status": approval.status, "id": approval.id, "customer": customer.name, "product": product.name,
            "quantity": approval.quantity, "unit": product.unit, "total": approval.total,
            "previous_balance": approval.previous_balance, "new_balance": approval.new_balance,
            "credit_limit": customer.credit_limit, "stock_available": product.stock}


def decide_approval(db: Session, user: User, approval_id: int, approve: bool):
    approval = db.query(Approval).filter(Approval.id == approval_id, Approval.shop_id == user.shop_id).first()
    if not approval:
        raise HTTPException(status_code=404, detail="Approval not found")
    if approval.status != "pending":
        raise HTTPException(status_code=409, detail=f"Approval is already {approval.status}")
    customer = db.query(Customer).filter(Customer.id == approval.customer_id, Customer.shop_id == user.shop_id).first()
    product = db.query(Product).filter(Product.id == approval.product_id, Product.shop_id == user.shop_id).first()
    if not approve:
        approval.status = "rejected"
        approval.decided_by = user.id
        approval.decided_at = datetime.now(timezone.utc)
        audit(db, user, "reject_approval", f"approval {approval.id}")
        db.commit()
        return {"status": "rejected", "id": approval.id, "customer": customer.name}
    if product.stock < approval.quantity:
        raise HTTPException(status_code=409, detail="Insufficient stock to approve this order")
    if customer.balance != approval.previous_balance:
        raise HTTPException(status_code=409, detail="Customer balance changed since approval was requested")
    return commit_order(db, user, customer, product, approval.quantity, approval.idempotency_key, approval)


def parse_demo_command(command: str, products: list[Product]) -> dict:
    number_units = re.findall(r"(?i)\b(\d+)\s*(?:tin|tins|can|cans|kg|kilo|packet|packets|pcs|piece|pieces|unit|units)\b", command)
    if not number_units:
        raise HTTPException(status_code=422, detail="Could not find a quantity in the command")
    quantity = int(number_units[-1])
    customer_match = re.search(r"(?i)\b(.+?)\s+(?:ke\s+khate\s+mein|ke\s+khate|ko|ke\s+liye)\b", command)
    if not customer_match:
        raise HTTPException(status_code=422, detail="Could not identify the customer")
    customer_name = customer_match.group(1).strip(" ,.!?")
    product_match = re.search(r"(?i)\b(?:tin|tins|can|cans|kg|kilo|packet|packets|pcs|piece|pieces|unit|units)\s+(.+?)(?:\s+(?:daal|add|de|dedo|dene|do|kar|please)\b|$)", command)
    product_text = product_match.group(1).strip(" ,.!?") if product_match else ""
    words = set(re.findall(r"[a-z]+", product_text.lower()))
    product = max(products, key=lambda p: len(words & set(re.findall(r"[a-z]+", p.name.lower()))), default=None)
    if not product or not words.intersection(set(re.findall(r"[a-z]+", product.name.lower()))):
        raise HTTPException(status_code=422, detail=f"Could not identify product '{product_text}'")
    return {"customer_name": customer_name, "product_name": product.name, "quantity": quantity}


def tool_logs(db: Session, user: User):
    rows = db.query(AuditLog).filter(AuditLog.shop_id == user.shop_id, AuditLog.user_id == user.id).order_by(AuditLog.id.desc()).limit(30).all()
    return [{"id": r.id, "tool": r.action, "details": r.details, "created_at": r.created_at.isoformat()} for r in reversed(rows)]
