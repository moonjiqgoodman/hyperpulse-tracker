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
BACKEND_URL = os.getenv("BACKEND_URL", "https://assethawk.jiqgoodman.my/api/meshtastic/gps")
INGEST_API_KEY = os.getenv("INGEST_API_KEY", "change-me-secret-key")
ALLOW_ZERO_COORDS = os.getenv("ALLOW_ZERO_COORDS", "false").lower() == "true"
LOG_ALL_PACKETS = os.getenv("LOG_ALL_PACKETS", "true").lower() == "true"


def load_psk_bytes(psk_b64: str) -> bytes:
    raw = base64.b64decode(psk_b64.strip())
    if len(raw) not in (16, 32):
        raise ValueError(f"Expected 16 or 32 byte PSK after base64 decode, got {len(raw)} bytes")
    return raw


def decrypt_mesh_packet(packet: mesh_pb2.MeshPacket, key: bytes) -> Optional[mesh_pb2.Data]:
    variant = packet.WhichOneof("payload_variant")
    if variant == "decoded":
        return packet.decoded

    if variant != "encrypted" or not packet.encrypted:
        return None

    from_num = getattr(packet, "from")
    nonce = struct.pack("<QII", packet.id & 0xFFFFFFFFFFFFFFFF, from_num & 0xFFFFFFFF, 0)

    cipher = Cipher(algorithms.AES(key), modes.CTR(nonce))
    decryptor = cipher.decryptor()
    plaintext = decryptor.update(packet.encrypted) + decryptor.finalize()

    data_msg = mesh_pb2.Data()
    data_msg.ParseFromString(plaintext)
    return data_msg


def _extract_coord_from_field(pos: mesh_pb2.Position, int_field: str, float_field: str) -> Optional[float]:
    if int_field in pos.DESCRIPTOR.fields_by_name and pos.HasField(int_field):
        return getattr(pos, int_field) / 1e7

    if float_field in pos.DESCRIPTOR.fields_by_name:
        val = float(getattr(pos, float_field))
        if val != 0.0:
            return val

    return None


def extract_position_fields(payload_bytes: bytes) -> tuple[Optional[dict], str]:
    pos = mesh_pb2.Position()
    pos.ParseFromString(payload_bytes)

    lat = _extract_coord_from_field(pos, "latitude_i", "latitude")
    lon = _extract_coord_from_field(pos, "longitude_i", "longitude")

    fields_summary = [(f.name, val) for f, val in pos.ListFields()]

    if lat is None or lon is None:
        return None, f"missing lat/lon; fields={fields_summary}"

    if not ALLOW_ZERO_COORDS and (lat == 0.0 and lon == 0.0):
        return None, f"zero coords (0.0, 0.0); fields={fields_summary}"

    altitude: Optional[float] = None
    if "altitude" in pos.DESCRIPTOR.fields_by_name and pos.HasField("altitude"):
        altitude = float(pos.altitude)
    elif "altitude_hae" in pos.DESCRIPTOR.fields_by_name and pos.HasField("altitude_hae"):
        altitude = float(pos.altitude_hae)

    sats: Optional[int] = None
    if "sats_in_view" in pos.DESCRIPTOR.fields_by_name and pos.HasField("sats_in_view"):
        sats = int(pos.sats_in_view)

    pos_ts: Optional[int] = None
    if "timestamp" in pos.DESCRIPTOR.fields_by_name and getattr(pos, "timestamp", 0):
        pos_ts = int(pos.timestamp)
    elif "time" in pos.DESCRIPTOR.fields_by_name and getattr(pos, "time", 0):
        pos_ts = int(pos.time)

    return {
        "latitude": round(lat, 7),
        "longitude": round(lon, 7),
        "altitude": altitude,
        "sats_in_view": sats,
        "position_timestamp": pos_ts,
    }, f"ok; fields={fields_summary}"


def format_node_hex(node_num: int) -> str:
    return f"!{node_num & 0xFFFFFFFF:08x}"


def portnum_label(portnum_val: int) -> str:
    try:
        return portnums_pb2.PortNum.Name(portnum_val)
    except ValueError:
        return str(portnum_val)


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Connected ({reason_code}), subscribing to {MQTT_TOPIC}", flush=True)
    client.subscribe(MQTT_TOPIC, qos=1)


def on_message(client, userdata, msg):
    try:
        envelope = mqtt_pb2.ServiceEnvelope()
        envelope.ParseFromString(msg.payload)

        if not envelope.HasField("packet"):
            if LOG_ALL_PACKETS:
                print(f"[SKIP] {msg.topic}: ServiceEnvelope has no packet", flush=True)
            return

        pkt = envelope.packet
        from_num = getattr(pkt, "from")
        from_hex = format_node_hex(from_num)

        data_msg = decrypt_mesh_packet(pkt, userdata["psk"])
        if data_msg is None:
            if LOG_ALL_PACKETS:
                print(
                    f"[SKIP] {msg.topic} from={from_hex} variant={pkt.WhichOneof('payload_variant')}",
                    flush=True,
                )
            return

        p_label = portnum_label(data_msg.portnum)
        if data_msg.portnum != portnums_pb2.POSITION_APP:
            if LOG_ALL_PACKETS:
                print(f"[RX] {msg.topic} from={from_hex} port={p_label}", flush=True)
            return

        parsed_pos, detail = extract_position_fields(data_msg.payload)
        if not parsed_pos:
            print(f"[SKIP POS] {msg.topic} from={from_hex}: {detail}", flush=True)
            return

        rx_time = getattr(pkt, "rx_time", 0)
        ts_epoch = parsed_pos["position_timestamp"] or rx_time or int(time.time())
        ts_iso = datetime.fromtimestamp(ts_epoch, tz=timezone.utc).isoformat()

        body = {
            "from_id": from_hex,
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
            f"alt={body['altitude']} sats={body['sats_in_view']} gw={body['gateway_id']} "
            f"status={resp.status_code}",
            flush=True,
        )
    except Exception as exc:
        print(f"[ERROR] Topic {msg.topic}: {exc}", flush=True)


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