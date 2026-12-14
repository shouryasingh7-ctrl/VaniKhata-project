import os

from dotenv import load_dotenv
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker


load_dotenv()
DATABASE_URL = (os.getenv("DATABASE_URL") or "sqlite:///./vanikhata.db").strip()
# Render/Heroku/Neon style URLs use "postgres://", which SQLAlchemy 2.x rejects.
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + DATABASE_URL[len("postgres://"):]

if DATABASE_URL.startswith("sqlite:///") and not DATABASE_URL.startswith("sqlite:///:memory:"):
    # Make sure the folder for the SQLite file exists; fall back to /tmp if it is not writable
    # (e.g. serverless / free tiers with no persistent disk).
    _path = os.path.abspath(DATABASE_URL[len("sqlite:///"):])
    try:
        os.makedirs(os.path.dirname(_path), exist_ok=True)
        if not os.access(os.path.dirname(_path), os.W_OK):
            raise PermissionError(_path)
    except OSError:
        import tempfile
        DATABASE_URL = "sqlite:///" + os.path.join(tempfile.gettempdir(), "vanikhata.db").replace("\\", "/")

connect_args = {"check_same_thread": False, "timeout": 30} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
Base = declarative_base()


if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def configure_sqlite(dbapi_connection, _):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.close()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
