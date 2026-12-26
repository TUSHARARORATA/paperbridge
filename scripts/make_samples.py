"""Draw the synthetic sample paper forms and their answer keys.

Every form is made up (no real organisation). The same code that draws a field records where its
writable area is, so the answer key is exact. The "photo" variants are the same forms warped,
shaded and noised like a phone photo; their answer-key boxes go through the same warp.

    .venv/bin/python scripts/make_samples.py      -> samples/forms/*.png + samples/forms/answers.json
"""
import json
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "samples" / "forms"
W, H = 1275, 1650  # US Letter at 150 dpi
SERIF = "/System/Library/Fonts/Supplemental/Georgia.ttf"
SERIF_B = "/System/Library/Fonts/Supplemental/Georgia Bold.ttf"
SANS = "/System/Library/Fonts/Supplemental/Arial.ttf"
SANS_B = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
INK = (25, 25, 30)


def f(path, size):
    return ImageFont.truetype(path, size)


class Form:
    def __init__(self, fid, title):
        self.id, self.title = fid, title
        self.im = Image.new("RGB", (W, H), (255, 255, 255))
        self.d = ImageDraw.Draw(self.im)
        self.fields = []
        self.y = 60

    # -- layout primitives -------------------------------------------------
    def header(self, org, title, sub):
        d = self.d
        d.text((70, self.y), org, font=f(SANS_B, 22), fill=INK)
        self.y += 34
        d.text((70, self.y), title, font=f(SERIF_B, 40), fill=INK)
        self.y += 58
        d.text((70, self.y), sub, font=f(SERIF, 19), fill=(70, 70, 70))
        self.y += 40
        d.line((70, self.y, W - 70, self.y), fill=INK, width=3)
        self.y += 30

    def section(self, name):
        self.y += 8
        self.d.rectangle((70, self.y, W - 70, self.y + 36), fill=(225, 225, 225))
        self.d.text((82, self.y + 6), name.upper(), font=f(SANS_B, 20), fill=INK)
        self.y += 56

    def _add(self, label, ftype, box, section, required=False, options=None):
        self.fields.append(dict(id=f"f{len(self.fields) + 1}", label=label, type=ftype,
                                box=[int(v) for v in box], section=section, required=required,
                                **({"options": options} if options else {})))

    def line_field(self, label, x0, x1, section, required=False, ftype="text", y=None):
        """Label on the left, writable underline to its right."""
        y = self.y if y is None else y
        fnt = f(SERIF, 21)
        self.d.text((x0, y), label + (" *" if required else ""), font=fnt, fill=INK)
        lx = x0 + fnt.getlength(label + (" *" if required else "")) + 12
        self.d.line((lx, y + 28, x1, y + 28), fill=INK, width=2)
        self._add(label, ftype, (lx, y - 6, x1, y + 28), section, required)

    def row(self, specs, section):
        """specs: list of (label, width_fraction, required, type)."""
        x, usable = 70, W - 140
        for label, frac, req, ftype in specs:
            x1 = x + usable * frac - 20
            self.line_field(label, x, x1, section, req, ftype)
            x = x + usable * frac
        self.y += 58

    def comb_date(self, label, section, required=True):
        fnt = f(SERIF, 21)
        self.d.text((70, self.y), label + (" *" if required else ""), font=fnt, fill=INK)
        x = 70 + fnt.getlength(label + " *") + 16
        x_start = x
        for group, n in (("MM", 2), ("DD", 2), ("YYYY", 4)):
            gx = x
            for _ in range(n):
                self.d.rectangle((x, self.y - 4, x + 30, self.y + 32), outline=INK, width=2)
                x += 30
            self.d.text((gx, self.y + 36), group, font=f(SANS, 13), fill=(90, 90, 90))
            x += 18
        self._add(label, "date", (x_start, self.y - 4, x - 18, self.y + 32), section, required)
        self.y += 74

    def checkboxes(self, question, options, section, multi=False):
        fnt = f(SERIF, 21)
        self.d.text((70, self.y), question, font=fnt, fill=INK)
        x = 70 + fnt.getlength(question) + 24
        for opt in options:
            self.d.rectangle((x, self.y + 2, x + 24, self.y + 26), outline=INK, width=2)
            self._add(f"{question} {opt}", "checkbox", (x, self.y + 2, x + 24, self.y + 26), section,
                      options=None)
            self.fields[-1]["group"] = question
            self.d.text((x + 32, self.y), opt, font=fnt, fill=INK)
            x += 32 + fnt.getlength(opt) + 36
        self.y += 52

    def box_field(self, label, height, section, required=False):
        self.d.text((70, self.y), label + (" *" if required else ""), font=f(SERIF, 21), fill=INK)
        self.y += 32
        self.d.rectangle((70, self.y, W - 70, self.y + height), outline=INK, width=2)
        self._add(label, "multiline", (70, self.y, W - 70, self.y + height), section, required)
        self.y += height + 24

    def signature(self, section):
        fnt = f(SERIF, 21)
        y = self.y + 20
        self.d.line((70, y + 40, 700, y + 40), fill=INK, width=2)
        self.d.text((70, y + 46), "Signature *", font=fnt, fill=INK)
        self._add("Signature", "signature", (70, y - 10, 700, y + 40), section, True)
        self.d.line((780, y + 40, W - 70, y + 40), fill=INK, width=2)
        self.d.text((780, y + 46), "Date *", font=fnt, fill=INK)
        self._add("Date signed", "date", (780, y - 10, W - 70, y + 40), section, True)
        self.y = y + 90

    def footer(self, text):
        self.d.text((70, H - 70), text, font=f(SANS, 15), fill=(110, 110, 110))

    def key(self, image_name, fields=None):
        return dict(form=self.id, title=self.title, image=image_name, width=W, height=H,
                    fields=fields if fields is not None else self.fields)


# -- the forms --------------------------------------------------------------

def clinic():
    fm = Form("clinic", "New Patient Registration")
    fm.header("RIVERBEND COMMUNITY HEALTH CENTRE", "New Patient Registration",
              "Please print clearly in ink. Fields marked * are required.")
    fm.section("About you")
    fm.row([("First name", 0.5, True, "text"), ("Last name", 0.5, True, "text")], "About you")
    fm.comb_date("Date of birth", "About you")
    fm.row([("Street address", 1.0, True, "text")], "About you")
    fm.row([("City", 0.45, True, "text"), ("State", 0.2, False, "text"), ("ZIP", 0.35, True, "text")], "About you")
    fm.row([("Phone", 0.5, True, "phone"), ("Email", 0.5, False, "email")], "About you")
    fm.checkboxes("Preferred contact:", ["Phone", "Text", "Email", "Mail"], "About you")
    fm.section("Health")
    fm.checkboxes("Do you have any allergies?", ["Yes", "No"], "Health")
    fm.box_field("If yes, list allergies and reactions", 110, "Health")
    fm.row([("Current medicines", 1.0, False, "text")], "Health")
    fm.section("Emergency contact")
    fm.row([("Contact name", 0.6, True, "text"), ("Relationship", 0.4, False, "text")], "Emergency contact")
    fm.row([("Contact phone", 0.5, True, "phone")], "Emergency contact")
    fm.section("Consent")
    fm.d.text((70, fm.y), "I confirm the information above is true to the best of my knowledge.",
              font=f(SERIF, 19), fill=INK)
    fm.y += 30
    fm.signature("Consent")
    fm.footer("Form RCH-01 · Sample form made for testing. Not a real organisation.")
    return fm


def library():
    fm = Form("library", "Library Card Application")
    fm.header("MAPLE HOLLOW PUBLIC LIBRARY", "Library Card Application",
              "Free for residents. Bring this form and proof of address to any branch.")
    fm.section("Applicant")
    fm.row([("Full name", 1.0, True, "text")], "Applicant")
    fm.comb_date("Date of birth", "Applicant")
    fm.row([("Home address", 1.0, True, "text")], "Applicant")
    fm.row([("Town", 0.6, True, "text"), ("Postcode", 0.4, True, "text")], "Applicant")
    fm.row([("Email", 0.6, False, "email"), ("Phone", 0.4, False, "phone")], "Applicant")
    fm.section("Card options")
    fm.checkboxes("Card type:", ["Adult", "Teen (13-17)", "Senior (65+)"], "Card options")
    fm.checkboxes("Large-print notices?", ["Yes", "No"], "Card options")
    fm.checkboxes("Send reminders by:", ["Email", "Text", "Post"], "Card options")
    fm.section("For applicants under 18")
    fm.row([("Parent or guardian name", 1.0, False, "text")], "For applicants under 18")
    fm.section("Agreement")
    fm.d.text((70, fm.y), "I agree to follow the library's borrowing rules and to report a lost card.",
              font=f(SERIF, 19), fill=INK)
    fm.y += 30
    fm.signature("Agreement")
    fm.footer("Form MHL-7 · Sample form made for testing. Not a real organisation.")
    return fm


def transport():
    fm = Form("transport", "Senior Ride Request")
    fm.header("EASTFIELD COUNTY SENIOR SERVICES", "Door-to-Door Ride Request",
              "Request at least 2 working days before your trip. Rides are free for residents 60+.")
    fm.section("Rider")
    fm.row([("Rider name", 0.65, True, "text"), ("Phone", 0.35, True, "phone")], "Rider")
    fm.row([("Pickup address", 1.0, True, "text")], "Rider")
    fm.checkboxes("Mobility aid:", ["None", "Cane", "Walker", "Wheelchair"], "Rider")
    fm.checkboxes("Travelling with a helper?", ["Yes", "No"], "Rider")
    fm.section("Trip")
    fm.comb_date("Trip date", "Trip")
    fm.row([("Appointment time", 0.4, True, "text"), ("Return time", 0.6, False, "text")], "Trip")
    fm.row([("Destination name", 1.0, True, "text")], "Trip")
    fm.row([("Destination address", 1.0, True, "text")], "Trip")
    fm.checkboxes("Trip purpose:", ["Medical", "Pharmacy", "Groceries", "Other"], "Trip")
    fm.box_field("Anything the driver should know", 120, "Trip")
    fm.signature("Trip")
    fm.footer("Form ECSS-R2 · Sample form made for testing. Not a real organisation.")
    return fm


# -- the phone-photo look -----------------------------------------------------

def homography(src, dst):
    a = []
    for (x, y), (u, v) in zip(src, dst):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    _, _, vt = np.linalg.svd(np.array(a, dtype=float))
    h = vt[-1].reshape(3, 3)
    return h / h[2, 2]


def apply_h(h, x, y):
    p = h @ np.array([x, y, 1.0])
    return p[0] / p[2], p[1] / p[2]


def photo(im, fields, seed):
    rnd = random.Random(seed)
    pw, ph = 1350, 1750  # canvas with a table around the paper
    j = lambda: rnd.uniform(-1, 1)
    src = [(0, 0), (W, 0), (W, H), (0, H)]
    dst = [(45 + 25 * j(), 40 + 20 * j()), (pw - 60 + 20 * j(), 70 + 20 * j()),
           (pw - 35 + 15 * j(), ph - 45 + 15 * j()), (30 + 15 * j(), ph - 60 + 20 * j())]
    hf = homography(src, dst)  # paper -> photo
    hinv = np.linalg.inv(hf)
    coeffs = (hinv / hinv[2, 2]).flatten()[:8]
    table = Image.new("RGB", (pw, ph), (118, 96, 74))
    warped = im.transform((pw, ph), Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC, fillcolor=None)
    mask = Image.new("L", (W, H), 255).transform((pw, ph), Image.PERSPECTIVE, tuple(coeffs), Image.BILINEAR)
    table.paste(warped, (0, 0), mask)
    arr = np.asarray(table).astype(float)
    yy, xx = np.mgrid[0:ph, 0:pw]
    light = 0.80 + 0.22 * (1 - ((xx - pw * 0.7) ** 2 + (yy - ph * 0.2) ** 2) ** 0.5 / (pw * 1.3))
    arr = arr * light[..., None] * np.array([1.0, 0.98, 0.93])
    arr += np.random.default_rng(seed).normal(0, 6, arr.shape)
    out = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
    new_fields = []
    for fl in fields:
        x0, y0, x1, y1 = fl["box"]
        pts = [apply_h(hf, x, y) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        new_fields.append({**fl, "box": [int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))]})
    return out, new_fields, (pw, ph)


# Which test-person value goes in each answer-key field (checkboxes: True = ticked).
ANSWERS = {
    "First name": "first_name", "Last name": "last_name", "Full name": "full_name", "Rider name": "full_name",
    "Date of birth": "dob", "Street address": "street", "Home address": "street", "Pickup address": "street",
    "City": "city", "Town": "city", "State": "state", "ZIP": "zip", "Postcode": "zip", "Phone": "phone",
    "Email": "email", "If yes, list allergies and reactions": "allergies", "Current medicines": "medicines",
    "Contact name": "contact_name", "Relationship": "relationship", "Contact phone": "contact_phone",
    "Appointment time": "appointment_time", "Return time": "return_time", "Destination name": "destination_name",
    "Destination address": "destination_address", "Trip date": "trip_date",
    "Anything the driver should know": "driver_note", "Parent or guardian name": "guardian",
    "Signature": "full_name", "Date signed": "signed_date",
}
TICKED = {"Preferred contact: Phone", "Do you have any allergies? Yes", "Card type: Senior (65+)",
          "Large-print notices? Yes", "Send reminders by: Text", "Mobility aid: Cane",
          "Travelling with a helper? No", "Trip purpose: Medical"}


def add_answers(fields):
    person = json.loads((ROOT / "samples" / "test-person.json").read_text())
    for fl in fields:
        if fl["type"] == "checkbox":
            fl["answer"] = fl["label"] in TICKED
        else:
            fl["answer"] = person[ANSWERS[fl["label"]]]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    keys = []
    for i, maker in enumerate((clinic, library, transport)):
        fm = maker()
        add_answers(fm.fields)
        name = f"{fm.id}.png"
        fm.im.save(OUT / name, optimize=True)
        keys.append(fm.key(name))
        ph_im, ph_fields, (pw, phh) = photo(fm.im, fm.fields, seed=7 + i)
        pname = f"{fm.id}-photo.jpg"
        ph_im.save(OUT / pname, quality=86)
        k = fm.key(pname, ph_fields)
        k.update(width=pw, height=phh, form=f"{fm.id}-photo")
        keys.append(k)
    (OUT / "answers.json").write_text(json.dumps(keys, indent=1))
    for k in keys:
        print(k["image"], len(k["fields"]), "fields")


if __name__ == "__main__":
    main()
