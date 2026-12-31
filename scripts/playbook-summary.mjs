// Acceptance numbers of one panel run.
//
// The denominator is the panel. `summarize` is given the panel's game ids and
// throws unless there is exactly one result for each of them: a missing,
// repeated or unknown game is an error, never a smaller denominator. A game
// that is not certified, for any reason, is in the count at 1x.

export const median = (list) => {
  const s = list.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Throws unless `results` holds one result per expected game id. */
export function assertComplete(results, expected) {
  const ids = results.map((r) => r.id);
  const seen = new Set();
  const repeated = ids.filter((id) => seen.size === seen.add(id).size);
  const want = new Set(expected.ids);
  const missing = expected.ids.filter((id) => !seen.has(id));
  const unknown = ids.filter((id) => !want.has(id));
  if (missing.length || repeated.length || unknown.length || results.length !== expected.ids.length)
    throw new Error(
      'INCOMPLETE PANEL RUN: ' + results.length + ' results for a panel of ' + expected.ids.length + ' games' +
        (missing.length ? '; missing ' + missing.join(', ') : '') +
        (repeated.length ? '; repeated ' + [...new Set(repeated)].join(', ') : '') +
        (unknown.length ? '; not in the panel ' + unknown.join(', ') : '') +
        '. No summary is produced.',
    );
  for (const r of results)
    if (!(r.status === 'verified' ? r.countedRatio > 0 : r.countedRatio === 1))
      throw new Error('Game ' + r.id + ' has status ' + r.status + ' but is counted at ' + r.countedRatio + '.');
}

/** `expected` is { name, sha256, ids } of the panel that was run. */
export function summarize(all, expected) {
  assertComplete(all, expected);
  const ratios = all.map((r) => r.countedRatio);
  // A game whose child crashed or ran past the hard limit has no certificate.
  const results = all.filter((r) => r.certificate);
  const verified = all.filter((r) => r.status === 'verified');
  const flags = (c) => c.verified && c.solvedOK && c.pairOK && c.seats.every((s) => s.valueOK && s.floorOK && s.absoluteOK);
  const count = (list) => list.reduce((o, k) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {});
  const seats = results.flatMap((r) => (r.seats ?? []).map((s) => ({ game: r.id, ...s })));
  return {
    panel: { name: expected.name, sha256: expected.sha256 },
    // Every acceptance number below is out of this many games.
    denominator: expected.ids.length,
    games: all.length,
    status: count(all.map((r) => r.status)),
    withoutCertificate: all.length - results.length,
    twoVerifiedAtFiveTimes: verified.filter((r) => r.countedRatio >= 5).length,
    twoVerifiedAtTenTimes: verified.filter((r) => r.countedRatio >= 10).length,
    medianRatioAllGames: median(ratios),
    minRatio: Math.min(...ratios),
    maxRatio: Math.max(...ratios),
    // Not an acceptance number. Games without a certificate have no byte counts
    // and are left out of this one figure only.
    aggregateRatioOfGamesWithCertificate:
      results.reduce((s, r) => s + r.certificate.fullBytes, 0) / results.reduce((s, r) => s + r.certificate.bytes, 0),
    everyCertifiedHoldsAllRulesInBothEvaluators: verified.every((r) => flags(r.certificate) && r.second && flags(r.second)),
    secondEvaluator: {
      ran: results.filter((r) => r.second).length,
      passesEveryLimitAlone: results.filter((r) => r.second?.verified).length,
      agree: results.filter((r) => r.plain?.agrees).length,
      worstDifferenceOfPot: Math.max(0, ...results.map((r) => r.plain?.worstDifferenceOfPot ?? 0)),
    },
    fallbackGames: all.filter((r) => r.status === 'fallback').map((r) => r.id),
    searchDeadlineHit: seats.filter((s) => s.deadlineHit).map((s) => s.game + '/' + s.seat),
    noRejectedSimplification: count(seats.filter((s) => s.noRejectedReason).map((s) => s.noRejectedReason.code)),
    meanExploitabilityPercentOfPot: {
      full: (results.reduce((s, r) => s + r.certificate.baseExploitability / r.certificate.pot, 0) / results.length) * 100,
      shipped: (results.reduce((s, r) => s + r.certificate.exploitability / r.certificate.pot, 0) / results.length) * 100,
    },
    worstIncreasePercentOfPotAmongCertified: Math.max(0, ...verified.map((r) => (r.certificate.increase / r.certificate.pot) * 100)),
    worstSeatDropPercentOfPotAmongCertified: Math.max(
      0,
      ...verified.flatMap((r) => r.certificate.seats.map((s) => (s.floorDrop / r.certificate.pot) * 100)),
    ),
    rulesPerSeat: {
      median: median(results.flatMap((r) => r.certificate.seats.map((s) => s.rules))),
      max: Math.max(...results.flatMap((r) => r.certificate.seats.map((s) => s.rules))),
    },
    labels: count(seats.map((s) => s.label ?? 'n/a')),
    bytesOverSchemaLowerBound: results.every((r) => r.seats.every((s) => s.lowerBoundBytes))
      ? {
          aggregate:
            results.reduce((t, r) => t + r.certificate.bytes, 0) /
            results.reduce((t, r) => t + r.seats.reduce((u, s) => u + s.lowerBoundBytes, 0), 0),
          worstGame: Math.max(...results.map((r) => r.certificate.bytes / r.seats.reduce((u, s) => u + s.lowerBoundBytes, 0))),
        }
      : null,
    medianGzipRatio: median(all.map((r) => (r.status === 'verified' ? r.certificate.gzipRatio : 1))),
    medianPackedBinaryRatio: results.every((r) => r.packed) ? median(all.map((r) => (r.status === 'verified' ? r.packed.ratio : 1))) : null,
    decoder: results.every((r) => r.decoder)
      ? {
          maxParseAndValidateMs: Math.max(...results.flatMap((r) => r.decoder.map((d) => d.parseAndValidateMs))),
          maxLookupMicroseconds: Math.max(...results.flatMap((r) => r.decoder.map((d) => d.lookupMicroseconds))),
        }
      : null,
    exportMs: { median: median(results.map((r) => r.exportMs)), max: Math.max(...results.map((r) => r.exportMs)) },
    belowFiveTimes: all.filter((r) => r.countedRatio < 5).map((r) => r.id + ' ' + r.status + ' x' + r.countedRatio.toFixed(2)),
  };
}
