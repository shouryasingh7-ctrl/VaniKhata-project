import asyncio
import json
import os
import uuid

import jwt
import websockets
from fastapi import WebSocket, WebSocketDisconnect
from jwt import PyJWTError

from ..database import SessionLocal
from ..models import User
from ..security import JWT_ALGORITHM, JWT_SECRET
from ..services import order_result


FUNCTIONS = [
    {
        "name": "prepare_order",
        "description": "Look up a customer and product, verify stock and credit rules, then prepare an order. This never commits without explicit confirmation or owner approval.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "customer_name": {"type": "STRING", "description": "Customer name in the shop ledger"},
                "product_name": {"type": "STRING", "description": "Product name from inventory"},
                "quantity": {"type": "INTEGER", "description": "Final corrected quantity"},
            },
            "required": ["customer_name", "product_name", "quantity"],
        },
        "behavior": "BLOCKING",
    },
    {
        "name": "confirm_order",
        "description": "Commit the prepared order only after the owner has explicitly confirmed the spoken read-back. If owner approval is pending, do not call this.",
        "parameters": {"type": "OBJECT", "properties": {}},
        "behavior": "BLOCKING",
    },
]


def _tool_setup():
    model = os.getenv("GEMINI_LIVE_MODEL", "gemini-4-live").strip()
    return {
        "setup": {
            "model": model if model.startswith("models/") else f"models/{model}",
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "systemInstruction": {
                "parts": [{
                    "text": (
                        "You are Vani, a careful Hindi/Hinglish/English shop ledger assistant. "
                        "Listen for self-corrections and use only the last quantity/product correction. "
                        "Before a normal order is saved, call prepare_order, read back customer, final quantity, "
                        "product and total, then ask for explicit confirmation. Call confirm_order only after a clear yes. "
                        "Never claim an order was saved before its tool result confirms completion. "
                        "If an order exceeds its credit limit, tell the owner it is pending and wait for the owner approval "
                        "in the dashboard. Never try to bypass validation or approval."
                    )
                }]
            },
            "tools": [{"functionDeclarations": FUNCTIONS}],
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        }
    }


async def live_endpoint(ws: WebSocket):
    token = ws.query_params.get("token", "")
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        db = SessionLocal()
        user = db.query(User).filter(User.id == int(claims["sub"]), User.shop_id == int(claims["shop"]), User.active.is_(True)).first()
        if not user:
            db.close()
            await ws.close(code=4401)
            return
        user_id, shop_id = user.id, user.shop_id
    except (PyJWTError, KeyError, ValueError):
        await ws.close(code=4401)
        return
    finally:
        if "db" in locals():
            db.close()

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        await ws.close(code=4403, reason="Gemini API key is not configured on the backend")
        return
    await ws.accept()
    upstream_url = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" + api_key
    draft = None
    db = SessionLocal()
    try:
        upstream = await websockets.connect(upstream_url, max_size=8 * 1024 * 1024, ping_interval=20)
        await upstream.send(json.dumps(_tool_setup()))
        await ws.send_json({"type": "connection", "status": "connected", "mode": "gemini_live"})

        async def forward_client():
            async for message in ws.iter_text():
                await upstream.send(message)

        async def forward_gemini():
            nonlocal draft
            async for message in upstream:
                try:
                    payload = json.loads(message)
                except json.JSONDecodeError:
                    await ws.send_json({"type": "error", "message": "Gemini returned an unreadable response"})
                    continue
                if payload.get("toolCall"):
                    responses = []
                    for call in payload["toolCall"].get("functionCalls", []):
                        try:
                            if call.get("name") == "prepare_order":
                                args = call.get("args") or {}
                                order = {
                                    "customer_name": str(args["customer_name"]),
                                    "product_name": str(args["product_name"]),
                                    "quantity": int(args["quantity"]),
                                    "idempotency_key": uuid.uuid5(uuid.NAMESPACE_URL, f"vanikhata:{user_id}:{call.get('id') or uuid.uuid4()}").hex,
                                }
                                result = order_result(db, user, **order, confirmed=False)
                                draft = order if result["status"] == "confirmation_required" else None
                            elif call.get("name") == "confirm_order":
                                if not draft:
                                    raise ValueError("There is no prepared order awaiting confirmation")
                                result = order_result(db, user, **draft, confirmed=True)
                                draft = None
                            else:
                                raise ValueError("Unsupported VaniKhata action")
                            from ..main import connections
                            await connections.publish(shop_id, {"type": "agent_update", "data": result})
                            response = {"result": result}
                            await ws.send_json({"type": "tool_result", "name": call.get("name"), "result": result})
                        except Exception as exc:
                            db.rollback()
                            message_text = getattr(exc, "detail", str(exc))
                            response = {"error": str(message_text)}
                            await ws.send_json({"type": "tool_error", "name": call.get("name"), "message": str(message_text)})
                        responses.append({"id": call.get("id"), "name": call.get("name"), "response": response})
                    if responses:
                        await upstream.send(json.dumps({"toolResponse": {"functionResponses": responses}}))
                await ws.send_text(json.dumps(payload))

        client_task = asyncio.create_task(forward_client())
        gemini_task = asyncio.create_task(forward_gemini())
        done, pending = await asyncio.wait({client_task, gemini_task}, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        for task in done:
            exception = task.exception()
            if exception and not isinstance(exception, (WebSocketDisconnect, websockets.ConnectionClosed)):
                raise exception
        await upstream.close()
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        try:
            await ws.send_json({"type": "error", "message": f"Gemini Live connection failed: {str(exc)}"})
        except Exception:
            pass
    finally:
        db.close()
        try:
            await ws.close()
        except Exception:
            pass
