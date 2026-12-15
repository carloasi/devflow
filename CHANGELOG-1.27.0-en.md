# Changelog

## [1.27.0] - 24/11/2026

### Added

- Passengers can now use a record locator credit (CF, credit file) from a different booking in **Sales.B2B.Order.Payments.Api**. This applies to organizations with the "third-party credit" feature enabled, either directly by organizationCode or through an organization group. For these organizations, the name match validation no longer applies. All other credit file validations still apply: valid record locator, active credit within its expiration date, available balance, same currency and same IATA. If the credit is larger than the booking amount, only the amount needed is applied and the rest stays available. If the credit is smaller than the booking amount, the remainder can be paid with another payment method or with credit from another booking. The payment response now includes a _credit_ block with the credit booking's record locator, the balance left after the credit is applied (0 with a null expiration when the credit is fully used), the currency and the expiration date. Organizations without this feature keep the current name match validation.

  **Affected artifacts:**
  - API: `Sales.B2B.Order.Payments.Api`
    - Method: `POST /api/v1/order/payments`

- Added V2 of the Credits report in **Sales.B2B.Reports.Api**. It queries by date range only (dataInicial and dataFinal) and no longer takes the day, month and week parameters, so a full period can be extracted in a single request. V2 requires both dates and checks that the range is valid: it returns HTTP 422 if a date is missing or if dataInicial is later than dataFinal. The period is limited to 31 days.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Api`
    - Method: `POST /api/v2/orders/reports/credits`
  - API: `Sales.B2B.Reports.Cron`

- Added V2 of the Payments report in **Sales.B2B.Reports.Api**. It queries by date range only (dataInicial and dataFinal) and no longer takes the day, month and week parameters, so a full period can be extracted in a single request. V2 requires both dates and checks that the range is valid: it returns HTTP 422 if a date is missing or if dataInicial is later than dataFinal. The period is limited to 31 days.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Api`
    - Method: `POST /api/v2/orders/reports/payments`
  - API: `Sales.B2B.Reports.Cron`

- Added V2 of the Sales report in **Sales.B2B.Reports.Api**. It queries by date range only (dataInicial and dataFinal) and no longer takes the day, month and week parameters, so a full period can be extracted in a single request. V2 requires both dates and checks that the range is valid: it returns HTTP 422 if a date is missing or if dataInicial is later than dataFinal. The period is limited to 31 days.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Api`
    - Method: `POST /api/v2/orders/reports/sales`
  - API: `Sales.B2B.Reports.Cron`

- Added V2 of the Reaccommodation report in **Sales.B2B.Reports.Api**. It queries by date range only (dataInicial and dataFinal) and no longer takes the day, month and week parameters, so a full period can be extracted in a single request. V2 requires both dates and checks that the range is valid: it returns HTTP 422 if a date is missing or if dataInicial is later than dataFinal. The period is limited to 31 days.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Api`
    - Method: `POST /api/v2/orders/reports/reaccommodation`
  - API: `Sales.B2B.Reports.Cron`

- Added V2 of the Payments report (**Sales.B2B.Reports.Api**), which uses a date range (dataInicial and dataFinal) as its period criteria. The response no longer includes the day, month and week granularity fields.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Api`
    - Method: `GET /api/v2/orders/reports/payments`

### Changed

- Fixed the CSV files for the Groups Portal reports that **Sales.B2B.Reports.Cron** compresses into ZIP files. Accented and special characters, including those in the headers, were displayed incorrectly. The B2B Bus now writes the CSVs as UTF-8 with BOM at the source, before compression, so the text displays correctly once the ZIP is extracted and the front end needs no extra handling. The report structure, delimiters and data are unchanged.

  **Affected artifacts:**
  - API: `Sales.B2B.Reports.Cron`

- Fixed the **Enterprise.Resources.Stations.Routes.Cron** query so that flights with stops are included in the routes base. All operated markets (direct flights, connecting markets and flights with stops) are now available to B2B Bus consumers. The handling of connecting markets was also fixed.

  **Affected artifacts:**
  - API: `Enterprise.Resources.Stations.Routes.Cron`

- Fixed the partial update of the booking contact (PATCH /orders/{recordLocator}/contact) on the B2B Bus. The update erased data already on file (such as country code, title and document), so Navitaire rejected the contact as incomplete (BookingContactInfoIncomplete). The handler now sends the Name and Address objects only when they are filled in, resends DistributionOption only when it is provided, and omits null fields from ContactNameRequest. The CompanyName validator also had the wrong error code, which kept the error message from reaching the consumer. That code is now fixed, and a 64-character limit validation was added. The endpoint's external contract is unchanged.

  **Affected artifacts:**
  - API: `PATCH /api/v1/order/{recordLocator}/contact`
