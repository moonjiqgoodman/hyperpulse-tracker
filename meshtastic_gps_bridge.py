from __future__ import annotations

import base64
import os
import struct
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import paho.mqtt.client as mqtt
import requests
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from google.protobuf.message import DecodeError
from meshtastic.protobuf import mesh_pb2, mqtt_pb2, portnums_pb2


def _load_dotenv_if_present() -> None:
    env_path = Path(__file__).resolve().parent / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        os.environ.setdefault(key, val)


_load_dotenv_if_present()

# --- Configuration via Environment Variables ---
MQTT_BROKER = os.getenv("MQTT_BROKER", "broker.emqx.io").strip()
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_USERNAME = os.getenv("MQTT_USERNAME", "").strip()
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD", "").strip()
MQTT_TOPIC = os.getenv("MQTT_TOPIC", "msh/haziq_rak/#").strip()

HUTAN_PSK_B64 = os.getenv("HUTAN_PSK_B64", "").strip()
HUTAN433_PSK_B64 = os.getenv("HUTAN433_PSK_B64", "").strip()

BACKEND_URL = os.getenv(
    "BACKEND_URL", "https://assethawk.jiqgoodman.my/api/meshtastic/gps"
).strip()
INGEST_API_KEY = (
    os.getenv("INGEST_API_KEY") or os.getenv("MESHTASTIC_INGEST_API_KEY") or ""
).strip()
ALLOW_ZERO_COORDS = os.getenv("ALLOW_ZERO_COORDS", "false").lower() in (
    "1",
    "true",
    "yes",
)


def load_psk_bytes(psk_b64: str, env_name: str = "HUTAN_PSK_B64") -> bytes:
    if not psk_b64:
        raise ValueError(f"{env_name} environment variable is required.")
    raw = base64.b64decode(psk_b64)
    if len(raw) == 1:
        # Meshtastic shorthand key index (e.g. 1 = default AQ== key)
        default_key = bytearray(
            b"\xd4\xf1\xbb\x3a\x20\x29\x07\x59\xf0\xbc\xff\xab\xcf\x4e\x69\x01"
        )
        default_key[-1] = (default_key[-1] + raw[0] - 1) & 0xFF
        return bytes(default_key)
    if len(raw) not in (16, 32):
        raise ValueError(
            f"Invalid PSK length ({len(raw)} bytes) for {env_name}. Expected 16 (AES-128) or 32 (AES-256) bytes."
        )
    return raw


def format_node_hex(node_num: int) -> str:
    return f"!{node_num & 0xFFFFFFFF:08x}"


def decrypt_mesh_packet(
    pkt: mesh_pb2.MeshPacket, psk_bytes: bytes
) -> mesh_pb2.Data | None:
    # Already decoded in plaintext
    if pkt.HasField("decoded"):
        return pkt.decoded

    encrypted_bytes = getattr(pkt, "encrypted", b"")
    if not encrypted_bytes:
        return None

    packet_id = getattr(pkt, "id", 0)
    from_node = getattr(pkt, "from", 0)

    # Meshtastic 16-byte AES-CTR nonce:
    # [packet_id (8B LE)] + [from_node (4B LE)] + [0x00000000 (4B)]
    nonce = struct.pack("<QI4s", packet_id, from_node & 0xFFFFFFFF, b"\x00\x00\x00\x00")

    cipher = Cipher(algorithms.AES(psk_bytes), modes.CTR(nonce))
    decryptor = cipher.decryptor()
    plaintext = decryptor.update(encrypted_bytes) + decryptor.finalize()

    data_msg = mesh_pb2.Data()
    data_msg.ParseFromString(plaintext)
    return data_msg


def extract_position_fields(pos: mesh_pb2.Position) -> dict[str, Any] | None:
    # Protobuf 7+ safe scalar reads (never call HasField on non-optional proto3 scalars)
    lat_i = getattr(pos, "latitude_i", 0)
    lon_i = getattr(pos, "longitude_i", 0)

    lat = lat_i * 1e-7 if lat_i else 0.0
    lon = lon_i * 1e-7 if lon_i else 0.0

    if not ALLOW_ZERO_COORDS and (lat == 0.0 and lon == 0.0):
        return None

    altitude = getattr(pos, "altitude", 0)
    sats_in_view = getattr(pos, "sats_in_view", 0)
    ground_speed = getattr(pos, "ground_speed", 0)
    ground_track = getattr(pos, "ground_track", 0)
    pos_time = getattr(pos, "time", 0)

    return {
        "latitude": round(lat, 7),
        "longitude": round(lon, 7),
        "altitude": altitude if altitude != 0 else None,
        "sats_in_view": sats_in_view if sats_in_view > 0 else None,
        "ground_speed": ground_speed if ground_speed > 0 else None,
        "ground_track": round(ground_track * 1e-5, 2) if ground_track > 0 else None,
        "gps_time": pos_time if pos_time > 0 else None,
    }


def post_to_backend(payload: dict[str, Any]) -> None:
    headers = {"Content-Type": "application/json"}
    if INGEST_API_KEY:
        headers["x-api-key"] = INGEST_API_KEY

    resp = requests.post(BACKEND_URL, json=payload, headers=headers, timeout=10)
    if 200 <= resp.status_code < 300:
        print(
            f"[POST OK] from={payload['from_id']} lat={payload['latitude']} lon={payload['longitude']} alt={payload['altitude']} status={resp.status_code}"
        )
    else:
        print(f"[POST FAIL] status={resp.status_code} body={resp.text[:300]}")


def on_connect(
    client: mqtt.Client,
    userdata: dict[str, Any],
    flags: Any,
    reason_code: Any,
    properties: Any = None,
) -> None:
    print(f"[MQTT] Connected ({reason_code}), subscribing to {MQTT_TOPIC}")
    client.subscribe(MQTT_TOPIC)


def on_message(
    client: mqtt.Client, userdata: dict[str, Any], msg: mqtt.MQTTMessage
) -> None:
    try:
        envelope = mqtt_pb2.ServiceEnvelope()
        envelope.ParseFromString(msg.payload)

        if not envelope.HasField("packet"):
            return

        pkt = envelope.packet
        from_node_num = getattr(pkt, "from", 0)
        from_id = format_node_hex(from_node_num)

        if "/hutan433/" in msg.topic and userdata["psk_433"] is not None:
            psk = userdata["psk_433"]
            default_channel = "hutan433"
        else:
            psk = userdata["psk"]
            default_channel = "hutan"

        data_msg = decrypt_mesh_packet(pkt, psk)
        if data_msg is None:
            return

        port_name = portnums_pb2.PortNum.Name(data_msg.portnum)

        if data_msg.portnum != portnums_pb2.PortNum.POSITION_APP:
            print(f"[RX] {msg.topic} from={from_id} port={port_name}")
            return

        pos = mesh_pb2.Position()
        pos.ParseFromString(data_msg.payload)

        coords = extract_position_fields(pos)
        if coords is None:
            print(f"[SKIP] {msg.topic} from={from_id} zero/no GPS fix yet")
            return

        gps_ts = coords.pop("gps_time")
        rx_time = getattr(pkt, "rx_time", 0)
        epoch_sec = gps_ts or rx_time or int(time.time())
        iso_timestamp = datetime.fromtimestamp(epoch_sec, tz=timezone.utc).isoformat()

        rx_snr = getattr(pkt, "rx_snr", 0.0)
        rx_rssi = getattr(pkt, "rx_rssi", 0)

        payload = {
            "from_id": from_id,
            "from_node_num": from_node_num,
            "gateway_id": getattr(envelope, "gateway_id", "") or None,
            "channel_id": getattr(envelope, "channel_id", "") or default_channel,
            "mqtt_topic": msg.topic,
            "rx_snr": round(float(rx_snr), 2) if rx_snr else None,
            "rx_rssi": int(rx_rssi) if rx_rssi else None,
            "timestamp": iso_timestamp,
            **coords,
        }

        post_to_backend(payload)

    except (DecodeError, InvalidTag) as exc:
        print(f"[SKIP-CORRUPT] Topic {msg.topic}: {exc}")
    except Exception as exc:
        if "Wire format was corrupt" in str(exc):
            print(f"[SKIP-CORRUPT] Topic {msg.topic}: {exc}")
            return
        print(f"[ERROR] Topic {msg.topic}: {exc}")


def main() -> None:
    psk_bytes = load_psk_bytes(HUTAN_PSK_B64, "HUTAN_PSK_B64")
    psk_433_bytes = (
        load_psk_bytes(HUTAN433_PSK_B64, "HUTAN433_PSK_B64")
        if HUTAN433_PSK_B64
        else None
    )

    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=f"hyperpulse-mesh-bridge-{int(time.time())}",
        userdata={"psk": psk_bytes, "psk_433": psk_433_bytes},
    )

    if MQTT_USERNAME:
        client.username_pw_set(MQTT_USERNAME, MQTT_PASSWORD or None)

    client.on_connect = on_connect
    client.on_message = on_message

    print(f"[INIT] Connecting to {MQTT_BROKER}:{MQTT_PORT} -> {BACKEND_URL}")
    client.connect(MQTT_BROKER, MQTT_PORT, keepalive=60)
    client.loop_forever()


if __name__ == "__main__":
    main()