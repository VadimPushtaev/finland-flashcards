"""Sync canonical card scores from their validated primary-sentence assessments."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import sys

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from card_creator.homebrew.score_sentences import make_report
from study.app.card_visibility import CHAPTER_IDS


def score_plan(root=ROOT):
    """Match every canonical card to its primary source by exact exported row."""
    report = make_report(root, CHAPTER_IDS, include_all_scores=True)
    sentences = {r['sentence_id']: r for r in report['sentences']}
    updates = {}
    for chapter in CHAPTER_IDS:
        path = root / 'data/homebrew/cards' / f'{chapter}.yaml'
        raw = path.read_text(encoding='utf-8')
        document = yaml.safe_load(raw)
        sources = {}
        for section in {c['section_id'] for c in document['cards']}:
            source_file = root / 'card_creator/homebrew/card_sources' / f'{section}.yaml'
            for item in yaml.safe_load(source_file.read_text())['cards']:
                key = (section, item['row_sha256'])
                if key in sources:
                    raise ValueError(f'Duplicate provenance: {key}')
                sources[key] = item
        seen, scores = set(), {}
        for card in document['cards']:
            flags = ' '.join('1' if o['id'] == card['correct_option_id'] else '0'
                             for o in card['options'])
            row = '|'.join([card['question'], card['category'], '2',
                            *(o['text'] for o in card['options']), '', flags, '2'])
            key = (card['section_id'], hashlib.sha256(row.encode()).hexdigest())
            if key not in sources or key in seen:
                raise ValueError(f'Missing or repeated provenance: {card["id"]}')
            seen.add(key)
            primary = sentences[sources[key]['primary_sentence_id']]
            if primary['section_id'] != card['section_id']:
                raise ValueError(f'Primary source belongs to another section: {card["id"]}')
            scores[card['id']] = primary['score']
        if seen != set(sources):
            raise ValueError(f'Unmatched source records: {chapter}')
        # Only the score field changes. Preserve card order and YAML formatting.
        lines = []
        for line in raw.splitlines(keepends=True):
            if line.startswith('  score:'):
                continue
            lines.append(line)
            if line.startswith('- id: '):
                identity = yaml.safe_load(line)[0]['id']
                lines.append(f'  score: {scores[identity]}\n')
        expected = ''.join(lines)
        updated = yaml.safe_load(expected)
        without_score = lambda c: {k: v for k, v in c.items() if k != 'score'}
        if ([without_score(c) for c in updated['cards']] !=
                [without_score(c) for c in document['cards']]):
            raise ValueError(f'Unexpected content change: {chapter}')
        if any(c['score'] != scores[c['id']] for c in updated['cards']):
            raise ValueError(f'Score insertion failed: {chapter}')
        updates[path] = expected
    return updates


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    updates = score_plan()
    stale = [p for p, text in updates.items() if p.read_text(encoding='utf-8') != text]
    if args.check and stale:
        parser.exit(1, 'Stale card scores: ' + ', '.join(p.name for p in stale) + '\n')
    if not args.check:
        for path in stale:
            path.write_text(updates[path], encoding='utf-8')
    print(f'Checked card scores for {len(updates)} chapters.')


if __name__ == '__main__':
    main()
