# Stockage VTB — Android SQLite / PWA IndexedDB

## Objectif

- GitHub Pages et la PWA restent strictement sur le stockage IndexedDB historique.
- L'APK Capacitor Android utilise une base SQLite native.
- L'interface et les formats d'export/import VTB restent identiques.
- La migration concerne uniquement les données déjà présentes dans l'ancienne base IndexedDB de l'APK : visites, référentiel et photos (Blob).

## Compatibilité

Le projet utilise Capacitor 7. Le plugin retenu pour l'implémentation Android est `@capacitor-community/sqlite@7.0.3` (branche majeure compatible Capacitor 7). Ne pas installer la version majeure 8/9 sans mettre à niveau Capacitor.

Documentation du plugin : https://github.com/capacitor-community/sqlite

## Modèle SQLite proposé

- `form_data(id TEXT PRIMARY KEY, payload TEXT NOT NULL)` : enregistrements de visite. Le payload JSON conserve les champs, l'arbre, les données de nœuds, plans, annotations, journal et fiches globales sans changement de structure.
- `referentiel_store(id TEXT PRIMARY KEY, payload TEXT NOT NULL)` : référentiel et métadonnées de synchronisation.
- `photo_store(id TEXT PRIMARY KEY, inspection_id TEXT, blob BLOB NOT NULL, created_at INTEGER)` : photos et images de plans.
- `storage_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)` : version du schéma et état de migration.

Les clés et payloads sont conservés à l'identique pour ne pas modifier les imports/exports ni les références photo.

## Migration initiale (Android seulement)

1. Détecter la plateforme native avec Capacitor. Sur le web, ne jamais charger ni initialiser SQLite.
2. Ouvrir la base IndexedDB historique en lecture seule et compter les visites, entrées de référentiel et photos.
3. Copier les trois stores dans SQLite dans une transaction cohérente, en conservant les Blob comme BLOB.
4. Relire SQLite et vérifier les identifiants, nombres d'enregistrements, tailles des Blob et références des photos/plans.
5. Écrire le marqueur de migration uniquement après validation complète.
6. Garder la base IndexedDB source intacte. Une migration interrompue doit pouvoir être relancée sans doublons ni perte.

La migration ne doit jamais effacer IndexedDB automatiquement. La suppression éventuelle de la copie source n'est pas prévue dans cette évolution.

## Garde-fous

- Ne pas modifier le code de stockage de la PWA/Pages.
- Ne pas activer un backend SQLite de secours sur le web.
- Ne pas considérer une migration comme terminée si une seule vérification échoue.
- Ne pas toucher aux données de production pendant les tests ; utiliser des données synthétiques.
- Le stockage de photos doit conserver le type MIME et le contenu binaire exacts.
- Les fonctions de diagnostic, nettoyage, sauvegarde, restauration et suppression en cascade doivent être adaptées au backend Android avant activation.

## État

La première étape a isolé l'ouverture IndexedDB dans `js/db/indexeddb-store.js`. Cette abstraction ne remplace pas encore les transactions utilisées par l'application. Le backend SQLite ne doit être activé qu'après adaptation et tests de tous les accès aux stores.
