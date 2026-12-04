from pydantic import BaseModel, ConfigDict, Field


class RegisterRequest(BaseModel):
    shop_name: str = Field(min_length=2, max_length=120)
    name: str = Field(min_length=2, max_length=120)
    email: str
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str
    password: str


class CustomerIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str = ""
    balance: int = Field(default=0, ge=0)
    credit_limit: int = Field(default=50000, ge=0)


class ProductIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    unit: str = "pcs"
    stock: int = Field(ge=0)
    unit_price: int = Field(ge=0)


class OrderIn(BaseModel):
    customer_name: str
    product_name: str
    quantity: int = Field(gt=0, le=10000)
    confirmed: bool = False
    idempotency_key: str = Field(min_length=8, max_length=80)


class AgentCommandIn(BaseModel):
    command: str = Field(min_length=3, max_length=1000)
    confirmed: bool = False
    idempotency_key: str = Field(min_length=8, max_length=80)


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)
