from __future__ import annotations

import base64
import os
import struct
import time
from datetime import datetime, timezone
from typing import Optional

import paho.mqtt.client as mqtt
import requests
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from meshtastic.protobuf import mesh_pb2, mqtt_pb2, portnums_pb2

MQTT_BROKER = os.getenv("MQTT_BROKER", "broker.emqx.io")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_TOPIC = os.getenv("MQTT_TOPIC", "msh/haziq_rak/#")

HUTAN_PSK_B64 = os.getenv("HUTAN_PSK_B64", "<YOUR_HUTAN_PSK_BASE64>")
BACKEND_URL = os.getenv("BACKEND_URL", "https://yourdomain.com/api/meshtastic/gps")
INGEST_API_KEY = os.getenv("INGEST_API_KEY", "change-me-secret-key")
ALLOW_ZERO_COORDS = os.getenv("ALLOW_ZERO_COORDS", "false").lower() == "true"


def load_psk_bytes(psk_b64: str) -> bytes:
    raw = base64.b64decode(psk_b64.strip())
    if len(raw) not in (16, 32):
        raise ValueError(f"Expected 16 or 32 byte PSK after base64 decode, got {len(raw)} bytes")
    return raw


def decrypt_mesh_packet(packet: mesh_pb2.MeshPacket, key: bytes) -> Optional[mesh_pb2.Data]:
    if packet.WhichOneof("payload_variant") == "decoded":
        return packet.decoded

    if packet.WhichOneof("payload_variant") != "encrypted" or not packet.encrypted:
        return None

    from_num = getattr(packet, "from")
    nonce = struct.pack("<QII", packet.id & 0xFFFFFFFF, from_num & 0xFFFFFFFF, 0)

    cipher = Cipher(algorithms.AES(key), modes.CTR(nonce))
    decryptor = cipher.decryptor()
    plaintext = decryptor.update(packet.encrypted) + decryptor.finalize()

    data_msg = mesh_pb2.Data()
    data_msg.ParseFromString(plaintext)
    return data_msg


def extract_position_fields(payload_bytes: bytes) -> Optional[dict]:
    pos = mesh_pb2.Position()
    pos.ParseFromString(payload_bytes)

    if pos.HasField("latitude_i"):
        lat = pos.latitude_i / 1e7
    elif getattr(pos, "latitude", 0.0) != 0.0:
        lat = float(pos.latitude)
    else:
        lat = None

    if pos.HasField("longitude_i"):
        lon = pos.longitude_i / 1e7
    elif getattr(pos, "longitude", 0.0) != 0.0:
        lon = float(pos.longitude)
    else:
        lon = None

    if lat is None or lon is None:
        return None

    if not ALLOW_ZERO_COORDS and (lat == 0.0 and lon == 0.0):
        return None

    if pos.HasField("altitude"):
        altitude = float(pos.altitude)
    elif getattr(pos, "altitude_hae", 0) != 0:
        altitude = float(pos.altitude_hae)
    else:
        altitude = None

    sats = int(pos.sats_in_view) if pos.HasField("sats_in_view") else None
    pos_ts = int(pos.timestamp) if getattr(pos, "timestamp", 0) else None

    return {
        "latitude": round(lat, 7),
        "longitude": round(lon, 7),
        "altitude": altitude,
        "sats_in_view": sats,
        "position_timestamp": pos_ts,
    }


def format_node_hex(node_num: int) -> str:
    return f"!{node_num & 0xFFFFFFFF:08x}"


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Connected ({reason_code}), subscribing to {MQTT_TOPIC}")
    client.subscribe(MQTT_TOPIC, qos=1)


def on_message(client, userdata, msg):
    try:
        envelope = mqtt_pb2.ServiceEnvelope()
        envelope.ParseFromString(msg.payload)

        if not envelope.HasField("packet"):
            return

        pkt = envelope.packet
        data_msg = decrypt_mesh_packet(pkt, userdata["psk"])
        if data_msg is None:
            return

        if data_msg.portnum != portnums_pb2.POSITION_APP:
            return

        parsed_pos = extract_position_fields(data_msg.payload)
        if not parsed_pos:
            return

        from_num = getattr(pkt, "from")
        rx_time = getattr(pkt, "rx_time", 0)
        ts_epoch = parsed_pos["position_timestamp"] or rx_time or int(time.time())
        ts_iso = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).isoformat()

        body = {
            "from_id": format_node_hex(from_num),
            "from_node_num": from_num,
            "gateway_id": envelope.gateway_id or None,
            "channel_id": envelope.channel_id or "hutan",
            "mqtt_topic": msg.topic,
            "latitude": parsed_pos["latitude"],
            "longitude": parsed_pos["longitude"],
            "altitude": parsed_pos["altitude"],
            "sats_in_view": parsed_pos["sats_in_view"],
            "timestamp": ts_iso,
            "rx_snr": getattr(pkt, "rx_snr", None),
            "rx_rssi": getattr(pkt, "rx_rssi", None),
        }

        resp = requests.post(
            BACKEND_URL,
            json=body,
            headers={
                "Content-Type": "application/json",
                "x-api-key": INGEST_API_KEY,
            },
            timeout=10,
        )
        resp.raise_for_status()
        print(
            f"[POST OK] {body['from_id']} -> ({body['latitude']}, {body['longitude']}) "
            f"alt={body['altitude']} sats={body['sats_in_view']} gw={body['gateway_id']}"
        )
    except Exception as exc:
        print(f"[ERROR] Topic {msg.topic}: {exc}")


def main():
    psk_bytes = load_psk_bytes(HUTAN_PSK_B64)
    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        userdata={"psk": psk_bytes},
    )
    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(MQTT_BROKER, MQTT_PORT, keepalive=60)
    client.loop_forever()


if __name__ == "__main__":
    main()