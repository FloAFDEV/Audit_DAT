// tests/jsonClone.test.ts
// jsonClone ≡ JSON.parse(JSON.stringify(x)) — résultat identique, copie
// indépendante de la source (les écritures terrain s'appuient dessus pour
// garder l'état « avant » intact : retour arrière, journal d'observations).
import { describe, it, expect } from 'vitest';
import { jsonClone } from '../utils/jsonClone';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { Lieu } from '../types';

const viaJson = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('jsonClone', () => {
    it('même résultat que JSON pour les cas limites', () => {
        const date = new Date('2026-01-02T03:04:05.000Z');
        const input = {
            s: 'é', n: 1.5, z: -0, nan: NaN, inf: -Infinity, t: true, nul: null,
            u: undefined, f: () => 1, sym: Symbol('x'),
            arr: [1, undefined, () => 1, null, 'x', { a: undefined, b: [] }],
            date, nested: { deep: { deeper: [{ x: 1 }] } },
            custom: { toJSON: () => ({ replaced: true }) },
            map: new Map([['a', 1]]), set: new Set([1]),
        };
        expect(JSON.stringify(jsonClone(input))).toBe(JSON.stringify(viaJson(input)));
        expect(jsonClone(input)).toEqual(viaJson(input));
        expect(jsonClone([undefined])).toEqual([null]);
        expect(jsonClone('x')).toBe('x');
        expect(() => jsonClone({ b: BigInt(1) })).toThrow(TypeError);
    });

    it('réseau initial + photos : sérialisation identique, copie indépendante', async () => {
        const lieux: Lieu[] = await generateInitialLieuxDataAsync();
        const photo = 'data:image/jpeg;base64,' + 'A'.repeat(200_000);
        (lieux[0] as unknown as { extra: unknown }).extra = { photo_base64: photo, missing: undefined };
        const clone = jsonClone(lieux);
        expect(JSON.stringify(clone)).toBe(JSON.stringify(lieux));
        expect(clone).toEqual(viaJson(lieux));
        // Aucun objet partagé : modifier la copie ne touche pas la source.
        expect(clone[0]).not.toBe(lieux[0]);
        expect(clone[0]!.modules[0]).not.toBe(lieux[0]!.modules[0]);
        clone[0]!.modules[0]!.data = null as never;
        clone[0]!.name = 'modifié';
        expect(lieux[0]!.modules[0]!.data).not.toBeNull();
        expect(lieux[0]!.name).not.toBe('modifié');
    });
});
