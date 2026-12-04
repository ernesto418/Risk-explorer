"""Generates a FICTIONAL requirements workbook in the layout the tool expects (the optional second workbook).

Only the sheet names follow the real convention ("HENSOLDT Secure SW req. <topic>", at most 31 characters as in Excel);
every requirement is invented.
Each requirement sheet has a title in B1 and the table header in row 3 from column B:
  ID, <word> Main Category, <word> Sub-category, <word> Group, Title, Description, <word> Implementation Priority (mil.),
  <word> Implementation Priority (civ.), Requirement standard origin, Requirement standard origin ID,
  Requirement origin priority, Requirement origin modal verb
<word> differs between sheets (the tool must not need it). The workbook deliberately contains mistakes:
a duplicate ID, a row without ID, a requirement without title, a sheet without one column, a sheet without header row, a main category and a
sub-category that are not in the lists ("Monitoring", "Certificates"), values written in another case,
and sheets that must be ignored (the sheet called exactly "HENSOLDT Secure SW req.", and sheets with other names).

Usage:  python3 make_requirements.py [output.xlsx]        python3 make_requirements.py --json   (what must be read)
"""
import json
import sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

PREFIX = "HENSOLDT Secure SW req."
HEAD = ["ID", "{w} Main Category", "{w} Sub-category", "{w} Group", "Title", "Description",
        "{w} Implementation Priority (mil.)", "{w} Implementation Priority (civ.)", "Requirement standard origin",
        "Requirement standard origin ID", "Requirement origin priority", "Requirement origin modal verb"]
KEYS = ["id", "mainCategory", "subCategory", "reqGroup", "title", "description", "prioMil", "prioCiv",
        "stdOrigin", "stdOriginId", "originPriority", "modalVerb"]

# (sheet topic, word before "Main Category"..., rows); a row = the 12 values, None = row with notes only (not read)
SHEETS = [
    ("Auth", "ACME", [
        ["AUTH-001", "Protect the Software", "Authentication", "Operator access", "Multi-factor authentication for operator accounts",
         "All operator accounts shall use multi-factor authentication.", "High", "High", "IEC 62443-4-2", "CR 1.1 RE 2", "SL 2", "shall"],
        ["AUTH-002", "Protect the Software", "Authorization", "Operator access", "Least privilege",
         "Access rights shall follow role based access control with least privilege.", "High", "Medium", "IEC 62443-4-2", "CR 2.1", "SL 2", "shall"],
        ["AUTH-003", "Protect the Software", "Authentication", "Accounts", "Account lockout",
         "Accounts shall be locked after five failed login attempts.", "Medium", "Medium", "OWASP ASVS 4.0", "V2.2.1", "L1", "shall"],
        ["AUTH-004", "Protect the Software", "Session Management", "Service accounts", "Credential rotation",
         "Service credentials should be rotated automatically.", "Medium", "Low", "OWASP ASVS 4.0", "V2.10.4", "L2", "should"],
        None,
        ["AUTH-005", "Prepare Organization", "Authorization", "Reviews", "",                     # no title -> warning
         "Access rights shall be reviewed every quarter.", "Low", "Low", "ISO/IEC 27001", "A.5.18", "", "shall"],
    ]),
    ("Comms", "Nordwind", [
        ["COM-001", "Produce well-secured Software - Technical Architecture", "Cryptography", "Devices", "Mutually authenticated TLS",
         "All device connections shall use mutually authenticated TLS 1.3.", "High", "High", "IEC 62443-4-2", "CR 3.1", "SL 3", "shall"],
        ["COM-002", "produce well-secured software - technical architecture", "data protection", "Telemetry", "Payload encryption",
         "Telemetry payloads shall be encrypted end to end.", "High", "Medium", "IEC 62443-4-2", "CR 4.1", "SL 2", "shall"],
        ["COM-003", "Produce well-secured Software - Technical Architecture", "API and Webinterfaces", "Messages", "Replay protection",
         "Messages with stale timestamps or reused nonces shall be rejected.", "Medium", "Medium", "OWASP ASVS 4.0", "V3.5.3", "L2", "shall"],
        ["AUTH-002", "Produce well-secured Software - DevSecOps", "Cryptography", "Devices", "Certificate pinning",   # duplicate ID -> error
         "The device firmware should pin the backend certificate.", "Medium", "Low", "OWASP MASVS", "NETWORK-4", "L2", "should"],
        ["", "Other topics", "Configuration", "Networks", "Network segmentation",                # no ID -> error
         "Management and telemetry networks shall be separated.", "High", "Medium", "IEC 62443-3-3", "SR 5.1", "SL 2", "shall"],
    ]),
    ("Logging", "ACME", [                                                                       # no "modal verb" column -> error
        ["LOG-001", "Respond to Vulnerabilities", "Logging", "Security events", "Security event forwarding",
         "Security events shall be forwarded to the central SIEM.", "High", "High", "IEC 62443-4-2", "CR 2.8", "SL 2", None],
        ["LOG-002", "Respond to Vulnerabilities", "Logging", "Administration", "Audit logs",
         "Administrative actions shall be kept in tamper evident audit logs.", "Medium", "High", "ISO/IEC 27001", "A.8.15", "", None],
        ["LOG-003", "Monitoring", "Certificates", "Operations", "Certificate expiry monitoring",
         "Certificate expiry dates should be monitored.", "Low", "Medium", "BSI IT-Grundschutz", "OPS.1.1.5", "", None],
    ]),
]


def expected():
    out = []
    for topic, _w, rows in SHEETS:
        for i, row in enumerate(rows):
            if row is None:
                continue
            out.append({"sheet": PREFIX + " " + topic, "row": 4 + i, **{k: ("" if v is None else v) for k, v in zip(KEYS, row)}})
    return out


def header(ws, word, skip=None):
    for c, name in enumerate(HEAD):
        if skip is not None and c == skip:
            continue
        col = 2 + c - (1 if skip is not None and c > skip else 0)
        cell = ws.cell(row=3, column=col, value=name.format(w=word))
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="3F4E5C")
        cell.alignment = Alignment(wrap_text=True, vertical="top")


def main(path):
    wb = Workbook()
    cover = wb.active
    cover.title = "Cover"
    cover["B2"] = "Secure software requirements (fictional sample for Risk Register Explorer)"
    cover["B4"] = "Only the sheets “" + PREFIX + " <topic>” are read by the tool."
    only = wb.create_sheet(PREFIX)                       # exactly the prefix: ignored, although it has the same table
    only["B1"] = "Overview of all requirement sheets"
    header(only, "ACME")
    only.cell(row=4, column=2, value="IGNORED-1"); only.cell(row=4, column=6, value="Must not be read")
    for topic, word, rows in SHEETS:
        ws = wb.create_sheet(PREFIX + " " + topic)
        ws["B1"] = "Secure software requirements: " + topic
        ws["B1"].font = Font(bold=True, size=14)
        skip = 11 if topic == "Logging" else None
        header(ws, word, skip)
        for i, row in enumerate(rows):
            if row is None:                              # a row with a note only (no ID, title or description): not read
                ws.cell(row=4 + i, column=3, value="Notes: see the identity policy")
                continue
            for c, v in enumerate(row):
                if skip is not None and c == skip:
                    continue
                col = 2 + c - (1 if skip is not None and c > skip else 0)
                if v not in (None, ""):
                    ws.cell(row=4 + i, column=col, value=v).alignment = Alignment(wrap_text=True, vertical="top")
        for col, width in zip("BCDEFGHIJKLM", [11, 16, 18, 16, 34, 60, 14, 14, 20, 14, 12, 12]):
            ws.column_dimensions[col].width = width
    draft = wb.create_sheet(PREFIX + " Draft")           # no header row: reported, not read
    draft["B1"] = "To be written"
    draft["B4"] = "DRAFT-1"
    other = wb.create_sheet("Other requirements")         # another name: ignored, although it has the same table
    header(other, "ACME")
    other.cell(row=4, column=2, value="OTHER-1"); other.cell(row=4, column=6, value="Must not be read")
    wb.save(path)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--json":
        print(json.dumps(expected()))
    else:
        main(sys.argv[1] if len(sys.argv) > 1 else "sample-requirements.xlsx")
