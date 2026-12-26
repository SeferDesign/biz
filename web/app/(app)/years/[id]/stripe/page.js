import TaxPage from '../../../../../components/TaxPage.js';
import { DetailGrid } from '../../../../../components/ResourcePage.js';
import { formatMoney } from '../../../../../lib/api.js';

export const metadata = { title: 'Stripe' };

export default function StripePage({ params }) {
  return (
    <TaxPage params={params} path="stripe">
      {(report) => (
        <section className="detail-section">
          <div className="section-heading"><h2>Stripe</h2></div>
          {report.stripe.status === 'off' && <p className="section-note">Stripe isn’t set up.</p>}
          {report.stripe.status === 'ok' && (
            <DetailGrid hideHeading items={[
              ['Charges (compare with 1099-K)', formatMoney(report.stripe.charges)],
              ['Processing fees from clients', formatMoney(report.processing_fees)],
              ['Stripe fees', formatMoney(report.stripe.fees)],
              ['Refunds', formatMoney(report.stripe.refunds)]
            ]} />
          )}
        </section>
      )}
    </TaxPage>
  );
}
