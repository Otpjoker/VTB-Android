# Stockage VTB : SQLite natif dans l'APK Android

## Séparation des plateformes

- **GitHub Pages / PWA** : le code source, l'index, le service worker et le stockage IndexedDB restent ceux de la branche `main`.
- **APK Android** : le workflow injecte un bundle SQLite uniquement dans le dossier généré `www/`. Il intercepte l'API IndexedDB utilisée par l'application et persiste les données dans la base SQLite native Capacitor.
- Le bridge source est rangé dans `scripts/` et n'est pas copié dans les ressources web. Le bundle final est généré uniquement dans `www/`. Le bridge est chargé avant `app.js` et bloque l'ouverture de la base applicative jusqu'à la fin de l'initialisation et de la migration.

## Données conservées

Les trois stores historiques sont conservés à l'identique du point de vue de l'application :

- `formData` : visites, arborescence, champs, données des nœuds, plans, annotations, journal et fiches globales.
- `referentielStore` : référentiel et métadonnées.
- `photoStore` : photos, images de plans, identifiants de visite et dates.

Le bridge utilise `vtb_records` (clé primaire composée store/clé, contenu JSON) et `vtb_meta` (marqueurs de migration). Les Blob et ArrayBuffer sont sérialisés sans perte de contenu dans le payload JSON (base64). Ils sont reconstruits en Blob/ArrayBuffer à la lecture. Cette représentation augmente le volume d'environ un tiers pour les photos, mais évite de changer le format métier ou les références des médias.

## Migration de l'ancienne base APK

Au premier démarrage avec cette version :

1. Ouverture de la base SQLite native.
2. Vérification du marqueur `legacy_migration_v1`.
3. Lecture de l'ancienne base IndexedDB `VTB_InspectionDB` en lecture seule.
4. Copie des trois stores, y compris les Blob des photos et plans, dans une transaction SQLite.
5. Comparaison du nombre de lignes SQLite au nombre d'enregistrements source.
6. Écriture du marqueur seulement après vérification et commit.

La base IndexedDB source n'est jamais supprimée ni modifiée par le bridge. Si la migration échoue, la transaction SQLite est annulée, le marqueur n'est pas posé et l'ouverture applicative échoue explicitement : il n'y a pas de bascule silencieuse vers deux stockages divergents. Une relance peut reprendre la migration.

## API IDB prise en charge

Le bridge couvre les opérations utilisées dans `js/app.js` : ouverture, transactions readonly/readwrite, `get`, `put`, `delete`, `getAll`, `getAllKeys`, `openCursor`, index `photoStore.inspectionId` et curseur de clés. Les transactions sont sérialisées pour conserver l'ordre et l'atomicité attendus.

## Build et validation

Le workflow Android :
- installe `@capacitor-community/sqlite@7.0.3` (compatible Capacitor 7) et esbuild ;
- copie le site dans `www/` ;
- bundle le bridge et l'insère uniquement dans `www/index.html` et le précache du service worker Android ;
- synchronise le plugin Capacitor puis compile l'APK debug.

Le workflow est aussi déclenché sur les pull requests vers `main`. Le bundle et la compilation Android doivent réussir avant fusion.

## Limites de validation

La compilation CI valide l'intégration et le packaging natif, mais la migration réelle doit encore être vérifiée sur une tablette Android avec une copie de sauvegarde représentative. Ne pas supprimer l'ancienne base IndexedDB avant ce test réel.

## Vérification sur la tablette existante

Pour conserver les données locales, **installer l'APK release signé par-dessus l'application existante, sans désinstaller l'ancienne version**. L'APK debug est utile pour la compilation mais sa signature de développement ne permet généralement pas de remplacer une APK release signée avec le keystore de production.

Après installation de la release signée :
1. Ouvrir l'application et laisser le premier démarrage terminer la migration.
2. Vérifier que les visites précédentes sont toujours listées.
3. Ouvrir une visite et vérifier les photos, les annotations et les plans.
4. Modifier un champ, revenir au tableau de bord, rouvrir la visite et vérifier la sauvegarde.
5. Exporter une visite avec photos en JSON et vérifier que l'export se termine.

Ne pas désinstaller l'application pendant ce test : Android supprimerait ses données locales, y compris la base IndexedDB source.
