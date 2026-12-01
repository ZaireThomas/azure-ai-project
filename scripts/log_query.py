"""Append one row to Query_Log.xlsx (creates the file on first use).

Usage: python scripts/log_query.py "<query>" "<short summary of the answer>"
"""

import sys
from datetime import date
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

LOG = Path(__file__).resolve().parent.parent / "Query_Log.xlsx"
HEADERS = ["#", "Date", "Query", "How it was answered (short form)"]
WIDTHS = [6, 12, 60, 80]
FONT = Font(name="Arial", size=10)


def main() -> None:
    query, answer = sys.argv[1], sys.argv[2]

    if LOG.exists():
        wb = load_workbook(LOG)
        ws = wb.active
    else:
        wb = Workbook()
        ws = wb.active
        ws.title = "Query Log"
        ws.append(HEADERS)
        for col, width in zip("ABCD", WIDTHS):
            ws.column_dimensions[col].width = width
        for cell in ws[1]:
            cell.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", start_color="1F4E78")
            cell.alignment = Alignment(vertical="center")
        ws.freeze_panes = "A2"

    ws.append([ws.max_row, date.today(), query, answer])
    for cell in ws[ws.max_row]:
        cell.font = FONT
        cell.alignment = Alignment(vertical="top", wrap_text=True)
    ws.cell(row=ws.max_row, column=2).number_format = "yyyy-mm-dd"

    wb.save(LOG)
    print(f"Logged entry {ws.max_row - 1} to {LOG}")


if __name__ == "__main__":
    main()
