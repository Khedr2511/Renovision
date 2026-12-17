"""Test the running AI service on your own room photos.

1. Start the service:  ./run.sh
2. Measure your room with a tape (length and width in metres).
3. Run:  .venv/bin/python try_scan.py photo1.jpg [photo2.jpg ...] --length 4.2 --width 3.6

It prints what the scan found and how far the room size is from your
measurement, so you can fill a results table for the report.
"""
import argparse
import json
import mimetypes
import os
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))

parser = argparse.ArgumentParser()
parser.add_argument("photos", nargs="+")
parser.add_argument("--length", type=float, help="real length of the room (m)")
parser.add_argument("--width", type=float, help="real width of the room (m)")
parser.add_argument("--room-type", default="")
parser.add_argument("--known-length", default="", help="send the longest wall to the scan")
parser.add_argument("--url", default="http://127.0.0.1:8000")
args = parser.parse_args()

catalogs = open(os.path.join(HERE, "tests", "catalogs.json")).read()
boundary = uuid.uuid4().hex
parts = []
for name, value in (("catalogs", catalogs), ("roomType", args.room_type), ("knownLength", args.known_length)):
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
for path in args.photos:
    kind = mimetypes.guess_type(path)[0] or "image/jpeg"
    head = (f'--{boundary}\r\nContent-Disposition: form-data; name="photos"; '
            f'filename="{os.path.basename(path)}"\r\nContent-Type: {kind}\r\n\r\n').encode()
    parts.append(head + open(path, "rb").read() + b"\r\n")
body = b"".join(parts) + f"--{boundary}--\r\n".encode()

request = urllib.request.Request(f"{args.url}/scan", data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
scan = json.load(urllib.request.urlopen(request, timeout=600))["scan"]

room = scan["room"]
print(f"Room type: {scan['roomType']}   confidence: {scan['confidence']}")
print(f"Room size: {room['length']} x {room['width']} m")
if args.length and args.width:
    real = sorted([args.length, args.width])
    got = sorted([room["length"], room["width"]])
    errors = [abs(g - r) / r * 100 for g, r in zip(got, real)]
    print(f"Real size: {args.length} x {args.width} m  ->  error {errors[0]:.0f}% / {errors[1]:.0f}%")
print(f"Wall colour: {scan['wallColor']}   {scan['floorMaterial']}")
print(f"{len(scan['items'])} items:")
for item in scan["items"]:
    source = item.get("source", {})
    print(f"  {item['name']:<15} wall={item['wall'] or '-':<6} x={item['x']:+.2f} z={item['z']:+.2f}"
          f"  score={source.get('score', '?')} photo={source.get('photo', 0) + 1}")
print(scan["notes"])
