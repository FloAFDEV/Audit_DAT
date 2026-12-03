// utils/jsonClone.ts
// =================================================================
// COPIE PROFONDE « JSON » SANS RECOPIE DES CHAÎNES
// -----------------------------------------------------------------
// Même résultat que JSON.parse(JSON.stringify(value)) — mêmes clés
// omises (undefined, fonctions, symboles), mêmes null dans les tableaux,
// toJSON() respecté (Date → chaîne ISO), NaN/Infinity → null, -0 → 0 — mais sans
// passer par une chaîne intermédiaire : les objets et tableaux sont
// recréés, les chaînes (immuables) sont partagées. Une station portant
// des photos annotées en base64 (plusieurs Mo) se copie donc en
// proportion de son nombre de champs, et non plus de la taille de ses photos.
// =================================================================

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const cloneValue = (value: unknown, key: string): Json | undefined => {
    if (value !== null && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
        value = (value as { toJSON: (key: string) => unknown }).toJSON(key);
    }
    switch (typeof value) {
        case 'string':
        case 'boolean':
            return value;
        case 'number':
            return Number.isFinite(value) ? (value === 0 ? 0 : value) : null; // -0 → 0 comme JSON
        case 'object': {
            if (value === null) return null;
            if (Array.isArray(value)) {
                const out: Json[] = new Array(value.length);
                for (let i = 0; i < value.length; i++) out[i] = cloneValue(value[i], String(i)) ?? null;
                return out;
            }
            const out: { [key: string]: Json } = {};
            for (const k of Object.keys(value)) {
                const v = cloneValue((value as Record<string, unknown>)[k], k);
                if (v !== undefined) out[k] = v;
            }
            return out;
        }
        default:
            // undefined, function, symbol : omis (null dans un tableau).
            // bigint : JSON.stringify lève — même comportement.
            if (typeof value === 'bigint') throw new TypeError('Do not know how to serialize a BigInt');
            return undefined;
    }
};

/** Équivalent de JSON.parse(JSON.stringify(value)), chaînes partagées. */
export const jsonClone = <T>(value: T): T => cloneValue(value, '') as T;
