import React from 'react';
import Link from 'next/link';
import MarketingPage from '../components/marketing/SiteChrome';
import { JOIN_TALENT_HREF, PLATFORM_PAGES, SOLUTIONS, startRequestHref } from '../components/marketing/siteMap';

function Arrow() {
  return <span aria-hidden="true" className="about-arrow">↗</span>;
}

function HeroIllustration() {
  return (
    <div className="about-hero-art" role="img" aria-label="Illustration of a professional and a business connected by workforce operations">
      <div className="about-hero-art__topline"><span>PEOPLE, WORK & POSSIBILITY</span><span>01 / 06</span></div>
      <svg viewBox="0 0 700 520" aria-hidden="true">
        <rect x="18" y="24" width="664" height="470" rx="6" fill="#E5EDFA" />
        <path d="M18 331h664v163H18z" fill="#D5E2F5" />
        <path d="M18 372h664" stroke="#B9CBE7" strokeWidth="2" />
        <path d="M61 330V115h138v215M81 143h38v55H81zm58 0h38v55h-38zm-58 78h38v55H81zm58 0h38v55h-38z" fill="#12366F" />
        <path d="M78 115l52-45 52 45" fill="#194887" />
        <path d="M494 331V190h125v141" fill="#fff" />
        <path d="M477 190l79-55 80 55" fill="#C3D6F3" />
        <rect x="517" y="218" width="31" height="49" rx="15" fill="#D8E5F7" />
        <rect x="565" y="218" width="31" height="49" rx="15" fill="#D8E5F7" />
        <path d="M315 291c-21 0-38-17-38-38v-15c0-21 17-38 38-38s38 17 38 38v15c0 21-17 38-38 38Z" fill="#C47A55" />
        <path d="M276 239c1-31 18-53 42-53 25 0 39 18 39 46-11-4-21-14-27-26-11 15-29 25-54 27Z" fill="#202C42" />
        <path d="M242 375c6-60 32-91 74-91 44 0 68 31 74 91" fill="#F5F7FA" />
        <path d="M282 303l34 35 34-35 16 72h-99z" fill="#1760D2" />
        <path d="M316 338v82" stroke="#0B2B69" strokeWidth="3" />
        <path d="M223 370h186" stroke="#9FB5D4" strokeWidth="2" />
        <rect x="188" y="111" width="316" height="74" rx="4" fill="#fff" />
        <circle cx="223" cy="148" r="17" fill="#DDF3EF" />
        <path d="M215 148h16m-8-8v16" stroke="#087E78" strokeWidth="2" strokeLinecap="round" />
        <text x="253" y="143" fill="#102A52" fontSize="13" fontFamily="Arial,sans-serif" fontWeight="700">A role shaped around real work</text>
        <text x="253" y="163" fill="#64748B" fontSize="11" fontFamily="Arial,sans-serif">Skills · experience · a team ready to grow</text>
        <path d="M198 185c13 35 40 52 80 58" fill="none" stroke="#1760D2" strokeWidth="2" strokeDasharray="4 7" />
        <circle cx="277" cy="243" r="5" fill="#0ABFBC" />
        <rect x="411" y="365" width="193" height="68" rx="4" fill="#0B2B69" />
        <text x="433" y="392" fill="#AFC9F5" fontSize="9" fontFamily="Arial,sans-serif" letterSpacing="1.4">THE WORK BEHIND THE WORK</text>
        <text x="433" y="414" fill="#fff" fontSize="12" fontFamily="Arial,sans-serif" fontWeight="700">Hiring · compliance · payroll</text>
        <path d="M393 385h18" stroke="#0ABFBC" strokeWidth="3" />
        <path d="M18 331h664" stroke="#9FB5D4" strokeWidth="2" />
      </svg>
      <div className="about-hero-art__caption"><span className="about-art-marker" /> Opportunity can begin anywhere.</div>
    </div>
  );
}

function PeopleIllustration() {
  return (
    <svg viewBox="0 0 540 330" role="img" aria-label="A professional steps from a local community toward new opportunities">
      <rect width="540" height="330" fill="#EAF1FC" />
      <path d="M0 231h540v99H0z" fill="#D9E5F6" />
      <path d="M0 247h540" stroke="#B9CAE2" strokeWidth="2" />
      <path d="M28 231v-86h94v86m-82-64h20v25H40zm35 0h20v25H75zm-35 38h20v26H40zm35 0h20v26H75z" fill="#A9BEDD" />
      <path d="M417 231V89h91v142" fill="#fff" />
      <path d="M403 89l59-42 60 42" fill="#1760D2" />
      <rect x="438" y="117" width="22" height="34" rx="11" fill="#DDE8F8" />
      <rect x="470" y="117" width="22" height="34" rx="11" fill="#DDE8F8" />
      <path d="M117 201c81-79 213-85 299-28" fill="none" stroke="#1760D2" strokeWidth="2" strokeDasharray="5 8" />
      <circle cx="117" cy="201" r="7" fill="#0ABFBC" /><circle cx="416" cy="173" r="7" fill="#1760D2" />
      <circle cx="283" cy="144" r="5" fill="#0ABFBC" />
      <path d="M245 209c-16 0-29-13-29-29v-11c0-16 13-29 29-29s29 13 29 29v11c0 16-13 29-29 29Z" fill="#8C533D" />
      <path d="M215 171c1-25 13-41 31-41 19 0 30 14 30 37-10-1-19-8-24-18-7 11-20 19-37 22Z" fill="#202C42" />
      <path d="M184 287c5-54 26-81 61-81 36 0 56 27 61 81" fill="#fff" />
      <path d="M219 214l26 27 26-27 13 73h-78z" fill="#0B2B69" />
      <path d="M245 242v59" stroke="#0ABFBC" strokeWidth="3" />
      <rect x="42" y="45" width="149" height="47" rx="3" fill="#fff" />
      <text x="58" y="65" fill="#64748B" fontSize="9" fontFamily="Arial,sans-serif" letterSpacing="1">A WIDER HORIZON</text>
      <text x="58" y="81" fill="#102A52" fontSize="11" fontFamily="Arial,sans-serif" fontWeight="700">Skills seen beyond borders</text>
    </svg>
  );
}

function ConnectionIllustration() {
  return (
    <div className="about-connection-art" role="img" aria-label="Business and professional environments connected through Kongila workforce infrastructure">
      <div className="about-connection-art__scene about-connection-art__scene--business">
        <span>THE BUSINESS</span>
        <svg viewBox="0 0 240 210" aria-hidden="true">
          <path d="M26 170V58h71v112M107 170V27h93v143" fill="#fff" />
          <path d="M18 58h87M99 27h110" stroke="#9CB4D6" strokeWidth="3" />
          <path d="M41 78h17v22H41zm0 39h17v22H41zm36-39h17v22H77zm0 39h17v22H77zm45-64h19v25h-19zm35 0h19v25h-19zm-35 41h19v25h-19zm35 0h19v25h-19zm-35 40h19v25h-19zm35 0h19v25h-19z" fill="#D7E4F5" />
          <path d="M20 171h190" stroke="#8EA5C5" strokeWidth="3" />
        </svg>
        <strong>Build across markets</strong>
      </div>
      <div className="about-connection-art__bridge">
        <span className="about-bridge-line" />
        <div className="about-bridge-core"><span className="about-bridge-mark">K</span><b>Kongila</b><small>WORKFORCE INFRASTRUCTURE</small></div>
        <span className="about-bridge-line" />
        <div className="about-bridge-operations"><span>HIRING</span><i /><span>COMPLIANCE</span><i /><span>PAYROLL</span></div>
      </div>
      <div className="about-connection-art__scene about-connection-art__scene--people">
        <span>THE PROFESSIONAL</span>
        <svg viewBox="0 0 240 210" aria-hidden="true">
          <path d="M0 169h240" stroke="#AABBD4" strokeWidth="3" />
          <path d="M159 169V69h64v100" fill="#fff" />
          <path d="M151 69l40-31 40 31" fill="#C5D6F0" />
          <rect x="173" y="89" width="14" height="22" rx="7" fill="#D9E5F6" /><rect x="195" y="89" width="14" height="22" rx="7" fill="#D9E5F6" />
          <circle cx="86" cy="81" r="25" fill="#B97455" /><path d="M61 80c1-22 12-36 27-36 17 0 27 13 27 34-8-2-16-9-21-17-7 10-18 16-33 19Z" fill="#18243A" />
          <path d="M43 169c4-49 18-72 43-72s40 23 44 72" fill="#1760D2" />
          <path d="M85 112v57" stroke="#DCE8FA" strokeWidth="3" />
          <circle cx="132" cy="94" r="17" fill="#DDF3EF" /><path d="M124 94h16m-8-8v16" stroke="#087E78" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <strong>Find opportunity beyond home</strong>
      </div>
    </div>
  );
}

export default function AboutPage() {
  return (
    <MarketingPage
      title="About"
      description="Kongila connects businesses and professionals across markets, with the hiring, compliance and payroll work that supports the relationship."
    >
      <div className="about-page">
        <section className="about-hero">
          <div className="mk-wrap about-hero__grid">
            <div className="about-hero__copy mk-reveal is-in">
              <p className="about-kicker"><span /> ABOUT KONGILA</p>
              <h1>Work should not be limited by <em>where someone lives.</em></h1>
              <p className="about-hero__lede">Kongila makes it easier for businesses to build a workforce across markets and for professionals to find opportunities beyond their local job market. We handle the hiring, compliance and payroll work behind that connection.</p>
              <div className="about-actions">
                <Link href={startRequestHref()} className="about-button about-button--light">Hire Talent <Arrow /></Link>
                <Link href={JOIN_TALENT_HREF} className="about-button about-button--outline">Join as Talent <Arrow /></Link>
              </div>
              <p className="about-hero__note"><span /> A workforce solutions company, built around people and the work that connects them.</p>
            </div>
            <div className="mk-reveal is-in"><HeroIllustration /></div>
          </div>
          <a className="about-scroll" href="#possibility"><span /> THE KONGILA STORY</a>
        </section>

        <section className="about-possibility" id="possibility">
          <div className="mk-wrap">
            <div className="about-section-heading mk-reveal">
              <div><p className="about-kicker about-kicker--blue"><span /> WHAT KONGILA MAKES POSSIBLE</p><h2>One connection.<br /><em>Two wider horizons.</em></h2></div>
              <p>Businesses can reach capable people across markets. Professionals can find work beyond their local job market. The opportunity moves in both directions.</p>
            </div>
            <div className="about-audiences">
              <article className="about-audience about-audience--business mk-reveal">
                <div className="about-audience__head"><span>01 / FOR BUSINESSES</span><b>Reach further.</b></div>
                <p>Build a workforce across markets without setting up hiring, compliance and payroll in each one.</p>
                <div className="about-business-scene" aria-hidden="true">
                  <div className="about-office"><i /><i /><i /><i /><i /><i /></div>
                  <div className="about-team"><span className="about-person about-person--one" /><span className="about-person about-person--two" /><span className="about-person about-person--three" /></div>
                  <div className="about-market-label">A wider talent network <b>↗</b></div>
                  <div className="about-scene-ground" />
                </div>
              </article>
              <article className="about-audience about-audience--talent mk-reveal">
                <div className="about-audience__head"><span>02 / FOR PROFESSIONALS</span><b>Be seen further.</b></div>
                <p>Open up opportunities beyond a local job market, with a profile verified rather than self-reported.</p>
                <div className="about-talent-scene"><PeopleIllustration /><span className="about-talent-scene__caption">A professional. A wider field of possibility.</span></div>
              </article>
            </div>
            <div className="about-operations mk-reveal">
              <div className="about-operations__index">03</div>
              <div className="about-operations__title"><span>THE WORK BEHIND IT</span><h3>People connect.<br />Operations make it work.</h3></div>
              <p>Kongila handles the hiring, compliance and payroll work that sits underneath both sides of the exchange.</p>
              <div className="about-operations__rail"><span>HIRING</span><i /><span>COMPLIANCE</span><i /><span>PAYROLL</span></div>
            </div>
          </div>
        </section>

        <section className="about-opportunity">
          <div className="mk-wrap about-opportunity__layout">
            <div className="about-opportunity__copy mk-reveal">
              <p className="about-kicker"><span /> A SHARED WORKFORCE</p>
              <h2>Opportunity should travel <em>both ways.</em></h2>
              <p>Businesses need capable people across markets. Professionals deserve access to work beyond the places they live. Kongila provides the workforce infrastructure that connects both sides.</p>
              <div className="about-opportunity__labels"><span><i /> Businesses</span><span><i /> Professionals</span><span><i /> Workforce operations</span></div>
            </div>
            <div className="mk-reveal"><ConnectionIllustration /></div>
          </div>
        </section>

        <section className="about-belief">
          <div className="mk-wrap about-belief__inner mk-reveal">
            <span className="about-belief__number">A PRINCIPLE FOR THE WORK</span>
            <div className="about-belief__statement"><span>People first.</span><em>Operations built<br />around them.</em></div>
            <div className="about-belief__aside"><span className="about-belief__rule" /><p>Workforce infrastructure matters because people and organisations need the right support to work together across markets.</p><b>KONGILA / WORKFORCE SOLUTIONS</b></div>
          </div>
          <svg className="about-belief__mark" viewBox="0 0 280 280" aria-hidden="true"><path d="M0 0h280v280H0z" fill="none"/><path d="M38 220V60h61c44 0 70 24 70 62s-26 62-70 62H91v36H38Zm53-82h9c16 0 25-5 25-16s-9-16-25-16h-9v32Zm91 82 62-160h29l-62 160h-29Z" fill="#1D4278" opacity=".36"/></svg>
        </section>

        <section className="about-ecosystem">
          <div className="mk-wrap">
            <div className="about-section-heading about-section-heading--ecosystem mk-reveal">
              <div><p className="about-kicker about-kicker--blue"><span /> THE KONGILA WORKFORCE ECOSYSTEM</p><h2>Connected work.<br /><em>Supported end to end.</em></h2></div>
              <p>Different ways to build a workforce, supported by the operations and platform capabilities behind the relationship.</p>
            </div>
            <div className="about-ecosystem-map mk-reveal">
              <div className="about-ecosystem-map__column">
                <div className="about-ecosystem-map__label"><span>01</span> WAYS TO BUILD</div>
                {SOLUTIONS.map((solution, index) => (
                  <Link className="about-ecosystem-link" href={`/solutions/${solution.slug}`} key={solution.slug}>
                    <span className="about-ecosystem-link__number">0{index + 1}</span><span><b>{solution.name}</b><small>{solution.summary}</small></span><Arrow />
                  </Link>
                ))}
              </div>
              <div className="about-ecosystem-map__spine" aria-hidden="true"><span /><b>K</b><span /></div>
              <div className="about-ecosystem-map__column about-ecosystem-map__column--platform">
                <div className="about-ecosystem-map__label"><span>02</span> THE WORK THAT CONNECTS IT</div>
                {PLATFORM_PAGES.map((item, index) => (
                  <Link className="about-platform-link" href={`/platform/${item.slug}`} key={item.slug}>
                    <span className="about-platform-link__node" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><span><b>{item.name}</b><small>{item.summary}</small></span><Arrow />
                  </Link>
                ))}
              </div>
              <div className="about-ecosystem-map__footer"><span>PEOPLE</span><i /><span>WORK</span><i /><span>WORKFORCE INFRASTRUCTURE</span></div>
            </div>
          </div>
        </section>

        <section className="about-closing">
          <div className="mk-wrap">
            <div className="about-closing__panel mk-reveal">
              <div className="about-closing__intro"><p className="about-kicker"><span /> YOUR NEXT STEP</p><h2>Build your team<br />with <em>Kongila.</em></h2><p>Whichever side of the workforce relationship you are on, there is a clear way to begin.</p></div>
              <div className="about-closing__paths">
                <Link href={startRequestHref()} className="about-path about-path--business"><span>FOR BUSINESSES</span><b>Tell us what your team needs.</b><strong>Get Started <Arrow /></strong></Link>
                <Link href={JOIN_TALENT_HREF} className="about-path about-path--talent"><span>FOR PROFESSIONALS</span><b>Take your next opportunity further.</b><strong>Join as Talent <Arrow /></strong></Link>
              </div>
              <span className="about-closing__folio">KONGILA / WORKFORCE SOLUTIONS</span>
            </div>
          </div>
        </section>
      </div>
    </MarketingPage>
  );
}
