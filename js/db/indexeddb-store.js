/* VTB — Adaptateur IndexedDB (PWA et navigateur)
 *
 * Ce module encapsule uniquement l'ouverture et la mise à niveau du schéma
 * historique. Les stores et leur contenu restent strictement inchangés.
 * Le futur adaptateur SQLite Android implémentera le même contrat.
 */
(function (global) {
    'use strict';

    const STORES = ['formData', 'referentielStore', 'photoStore'];

    function open(version) {
        return new Promise((resolve, reject) => {
            let request;

            try {
                request = version
                    ? indexedDB.open('VTB_InspectionDB', version)
                    : indexedDB.open('VTB_InspectionDB');
            } catch (error) {
                reject(error);
                return;
            }

            request.onupgradeneeded = function (event) {
                const database = event.target.result;

                if (!database.objectStoreNames.contains('formData')) {
                    database.createObjectStore('formData', { keyPath: 'id' });
                }
                if (!database.objectStoreNames.contains('referentielStore')) {
                    database.createObjectStore('referentielStore', { keyPath: 'id' });
                }
                if (!database.objectStoreNames.contains('photoStore')) {
                    const photos = database.createObjectStore('photoStore', { keyPath: 'id' });
                    photos.createIndex('inspectionId', 'inspectionId', { unique: false });
                }
            };

            request.onsuccess = function (event) {
                const database = event.target.result;
                const missing = STORES.filter(name => !database.objectStoreNames.contains(name));

                // Auto-réparation du schéma historique : ne supprime aucune donnée.
                if (missing.length) {
                    const nextVersion = database.version + 1;
                    database.close();
                    open(nextVersion).then(resolve, reject);
                    return;
                }

                resolve(database);
            };

            request.onerror = function () {
                if (request.error && request.error.name === 'VersionError' && version) {
                    // Une base plus récente existe déjà : l'ouvrir sans imposer de version.
                    open().then(resolve, reject);
                    return;
                }
                reject(request.error || new Error('Ouverture IndexedDB impossible'));
            };

            request.onblocked = function () {
                reject(new Error('Fermez les autres onglets VTB puis rechargez la page.'));
            };
        });
    }

    global.VTBIndexedDB = Object.freeze({ open });
})(window);
