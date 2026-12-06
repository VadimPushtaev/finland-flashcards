"""Score validated Homebrew assessments and select sentences by chapter threshold, read-only."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from study.app.card_visibility import read_thresholds

WEIGHTS = {'exam_relevance': 9, 'knowledge_value': 6,
           'question_suitability': 4, 'factual_specificity': 1}


def score(scores):
    """Return the agreed 0-60 score; risk and confidence do not reduce priority."""
    total = 0
    for key, weight in WEIGHTS.items():
        value = scores.get(key)
        if type(value) is not int or not 0 <= value <= 3:
            raise ValueError(f'{key} must be an integer from 0 through 3')
        total += weight * value
    return total


def assessment_helper(root):
    """Load the existing assessment skill's source and validation implementation."""
    path = root / '.agents/skills/assess-homebrew-sentences/scripts/assessments.py'
    spec = importlib.util.spec_from_file_location('homebrew_assessments', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_assessments(helper, sections, sentences, data_dir, section_ids=None):
    """Read requested section assessments; scan the collection only when requested."""
    records, inputs, excluded = {}, {}, []
    paths = data_dir.glob('*.yaml') if section_ids is None else (
        data_dir / f'{identity}.yaml' for identity in section_ids)
    for path in sorted(paths):
        try:
            section_id = path.stem
            if section_id not in sections:
                raise ValueError(f'Unknown section filename: {section_id}')
            raw = path.read_bytes()
            document = yaml.safe_load(raw)
            helper.validate_document(document, section_id, sections[section_id], sentences)
            records.update((r['sentence_id'], r) for r in document['assessments'])
            inputs[section_id] = {
                'assessment_sha256': hashlib.sha256(raw).hexdigest(),
                'source_sha256': document['source_sha256'],
            }
        except (ValueError, OSError, yaml.YAMLError) as error:
            excluded.append({'path': str(path), 'error': str(error)})
    return records, inputs, excluded


def review_flags(record):
    """Identify review needs without changing scores or removing candidates."""
    flags = []
    if record['scores']['change_risk'] >= 2:
        flags.append('verify_changeable_fact')
    if record['assessment_confidence'] == 'low':
        flags.append('low_assessment_confidence')
    if record['scores']['question_suitability'] <= 1:
        flags.append('question_needs_reworking')
    return flags


def make_report(root, requested, *, all_assessed=False, include_all_scores=False, data_dir=None):
    """Score requested material with fixed cutoffs independent of other chapters."""
    helper = assessment_helper(root)
    sections, sentences, targets = helper.source_index(root)
    selected = None if all_assessed else helper.resolve(requested, sentences, targets)
    section_ids = None if all_assessed else {sentences[s]['section_id'] for s in selected}
    records, inputs, excluded = load_assessments(
        helper, sections, sentences, data_dir or root / 'card_creator/homebrew/assessments',
        section_ids=section_ids)
    if all_assessed:
        selected = [s for s in sentences if s in records]
    missing = [s for s in selected if s not in records]
    if missing:
        detail = '; '.join(f"{item['path']}: {item['error']}" for item in excluded)
        raise ValueError(
            'Missing or invalid requested assessments: ' + ', '.join(missing) +
            '. Use $assess-homebrew-sentences for these targets, then retry.' +
            (' Invalid files: ' + detail if detail else ''))
    records = {s: records[s] for s in selected}
    values = {s: score(r['scores']) for s, r in records.items()}
    if not values:
        raise ValueError('No current assessments; use $assess-homebrew-sentences first')
    thresholds = read_thresholds(root / 'data/homebrew')
    chapter_for = {s: sections[sentences[s]['section_id']]['chapter_id'] for s in selected}
    eligible = 0
    output = []
    for identity in selected:
        value = values[identity]
        meets_threshold = value >= thresholds[chapter_for[identity]]
        if meets_threshold:
            eligible += 1
        if meets_threshold or include_all_scores:
            record = records[identity]
            output.append({
                **record, 'section_id': sentences[identity]['section_id'],
                'text': sentences[identity]['text'], 'score': value,
                'review_flags': review_flags(record),
            })
    return {
        'schema_version': 2,
        'formula': '9*exam_relevance + 6*knowledge_value + 4*question_suitability + factual_specificity',
        'score_range': [0, 60],
        'calibration': {
            'scope': 'all_assessed' if all_assessed else 'requested',
            'chapter_thresholds': {c: thresholds[c] for c in sorted(set(chapter_for.values()))},
            'assessed_sentences': len(records), 'assessed_sections': len(inputs),
            'meeting_threshold': eligible,
        },
        'assessment_inputs': inputs,
        'excluded_invalid_files': excluded,
        'requested_sentence_ids': selected,
        'includes_below_threshold': include_all_scores,
        'selected_count': len(output),
        'sentences': output,
    }


def main():
    """Emit a reproducible selection report; do not edit assessment files."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('targets', nargs='*', help='Canonical chapter, section, or sentence IDs')
    parser.add_argument('--all-assessed', action='store_true', help='Report all current assessed sentences')
    parser.add_argument('--include-all-scores', action='store_true',
                        help='Also include sentences below their chapter threshold')
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--data-dir', type=Path, help='Alternative assessment directory')
    args = parser.parse_args()
    if bool(args.targets) == args.all_assessed:
        parser.error('Provide target IDs or --all-assessed, exclusively')
    try:
        report = make_report(args.root.resolve(), args.targets, all_assessed=args.all_assessed,
                             include_all_scores=args.include_all_scores, data_dir=args.data_dir)
        print(json.dumps(report, ensure_ascii=False, indent=2))
    except (ValueError, OSError, yaml.YAMLError) as error:
        parser.exit(1, f'Scoring error: {error}\n')


if __name__ == '__main__':
    main()
