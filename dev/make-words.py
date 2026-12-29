#!/usr/bin/env python3
"""Rebuilds tools/password/words.js from the EFF large word list (CC BY 4.0).

Usage: make-words.py eff_large_wordlist.txt > words.js
The file comes from https://www.eff.org/dice
"""
import re
import sys

with open(sys.argv[1], encoding="ascii") as f:
    words = [line.split()[1] for line in f if line.strip()]
assert len(words) == len(set(words)) == 7776, "expected 7776 different words"
assert all(re.fullmatch(r"[a-z]+(-[a-z]+)?", w) for w in words), "unexpected characters"

print("// Made by dev/make-words.py from the EFF large word list")
print("// (https://www.eff.org/dice), Electronic Frontier Foundation, CC BY 4.0.")
print("// Do not edit by hand.")
print("export const WORDS = '" + " ".join(words) + "'.split(' ');")
