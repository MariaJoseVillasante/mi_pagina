(function() {
  "use strict";

  /**
   * Apply .scrolled class to the body when page is scrolled
   */
  function toggleScrolled() {
    const body = document.body;
    const header = document.querySelector('#header');
    if (!header) return;
    if (!header.classList.contains('scroll-up-sticky') && !header.classList.contains('sticky-top') && !header.classList.contains('fixed-top')) return;
    window.scrollY > 100 ? body.classList.add('scrolled') : body.classList.remove('scrolled');
  }

  /**
   * Shared navigation: native disclosure buttons and a usable no-JS fallback.
   */
  const navmenu = document.querySelector('#navmenu');
  const mobileNavToggleBtn = document.querySelector('.mobile-nav-toggle');

  if (navmenu && mobileNavToggleBtn) {
    const desktopNavigation = window.matchMedia('(min-width: 1200px)');
    const dropdowns = Array.from(navmenu.querySelectorAll('.dropdown')).map(item => ({
      item,
      button: item.querySelector(':scope > .toggle-dropdown'),
      list: item.querySelector(':scope > ul'),
      hovered: false
    })).filter(dropdown => dropdown.button && dropdown.list);

    function setDropdownExpanded(dropdown, expanded, restoreFocus = true) {
      if (!expanded && restoreFocus && dropdown.list.contains(document.activeElement)) {
        dropdown.button.focus();
      }
      dropdown.button.setAttribute('aria-expanded', String(expanded));
      dropdown.list.classList.toggle('dropdown-active', expanded);
    }

    function closeDropdowns(restoreFocus = true) {
      dropdowns.forEach(dropdown => setDropdownExpanded(dropdown, false, restoreFocus));
    }

    function setMobileNavExpanded(expanded, focusFirstLink = false) {
      if (!expanded && !desktopNavigation.matches &&
          navmenu.querySelector('#navmenu-links').contains(document.activeElement)) {
        mobileNavToggleBtn.focus();
      }
      document.body.classList.toggle('mobile-nav-active', expanded);
      mobileNavToggleBtn.classList.toggle('bi-list', !expanded);
      mobileNavToggleBtn.classList.toggle('bi-x', expanded);
      mobileNavToggleBtn.setAttribute('aria-expanded', String(expanded));
      mobileNavToggleBtn.setAttribute('aria-label', expanded ? 'Cerrar menú de navegación' : 'Abrir menú de navegación');
      if (!expanded) closeDropdowns(false);
      if (expanded && focusFirstLink) navmenu.querySelector('a')?.focus();
    }

    mobileNavToggleBtn.addEventListener('click', event => {
      setMobileNavExpanded(!document.body.classList.contains('mobile-nav-active'), event.detail === 0);
    });

    dropdowns.forEach(dropdown => {
      dropdown.button.addEventListener('click', () => {
        setDropdownExpanded(dropdown, dropdown.button.getAttribute('aria-expanded') !== 'true');
      });
      dropdown.item.addEventListener('pointerenter', event => {
        if (desktopNavigation.matches && event.pointerType !== 'touch') {
          dropdown.hovered = true;
          setDropdownExpanded(dropdown, true);
        }
      });
      dropdown.item.addEventListener('pointerleave', () => {
        dropdown.hovered = false;
        if (desktopNavigation.matches && !dropdown.item.contains(document.activeElement)) {
          setDropdownExpanded(dropdown, false);
        }
      });
      dropdown.item.addEventListener('focusout', event => {
        if (!dropdown.item.contains(event.relatedTarget) && !dropdown.hovered) {
          setDropdownExpanded(dropdown, false, false);
        }
      });
    });

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      const openDropdown = dropdowns.find(dropdown =>
        dropdown.button.getAttribute('aria-expanded') === 'true' &&
        dropdown.item.contains(document.activeElement));
      if (openDropdown) {
        event.preventDefault();
        setDropdownExpanded(openDropdown, false);
        openDropdown.button.focus();
      } else if (document.body.classList.contains('mobile-nav-active')) {
        event.preventDefault();
        setMobileNavExpanded(false);
        mobileNavToggleBtn.focus();
      }
    });

    navmenu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        if (document.body.classList.contains('mobile-nav-active')) setMobileNavExpanded(false);
        else closeDropdowns();
      });
    });

    document.addEventListener('click', event => {
      if (!navmenu.contains(event.target) || event.target === navmenu) {
        if (document.body.classList.contains('mobile-nav-active')) {
          // A click on the non-focusable backdrop can blur a link before this handler.
          if (document.activeElement === document.body) mobileNavToggleBtn.focus();
          setMobileNavExpanded(false);
        } else closeDropdowns();
      }
    });

    navmenu.addEventListener('focusout', event => {
      if (event.relatedTarget && !navmenu.contains(event.relatedTarget) &&
          document.body.classList.contains('mobile-nav-active')) setMobileNavExpanded(false);
    });

    desktopNavigation.addEventListener('change', () => {
      const activeElement = document.activeElement;
      dropdowns.forEach(dropdown => { dropdown.hovered = false; });
      if (!desktopNavigation.matches && navmenu.contains(activeElement)) mobileNavToggleBtn.focus();
      closeDropdowns();
      setMobileNavExpanded(false);
      if (desktopNavigation.matches && activeElement === mobileNavToggleBtn) navmenu.querySelector('a')?.focus();
    });

    // Hide the fallback only after all controls have their listeners.
    document.documentElement.classList.add('navmenu-enhanced');
  }

  /**
   * Preloader
   */
  const preloader = document.querySelector('#preloader');
  if (preloader) {
    if (document.readyState === 'complete') {
      preloader.remove();
    } else {
      preloader.classList.add('is-active');
      window.addEventListener('load', () => {
        preloader.remove();
      }, { once: true });
    }
  }

  /**
   * Contact authorization: preserve native validation and submission.
   */
  const contactAuthorization = document.querySelector('#autorizacion-contacto');
  if (contactAuthorization) {
    const updateAuthorizationValidity = () => {
      contactAuthorization.setCustomValidity(contactAuthorization.checked ? '' :
        'Para enviar tu consulta, debes autorizar el tratamiento de tus datos personales');
    };
    contactAuthorization.addEventListener('input', updateAuthorizationValidity);
    contactAuthorization.addEventListener('change', updateAuthorizationValidity);
    updateAuthorizationValidity();
  }

  /**
   * Scroll top button
   */
  const scrollTopBtn = document.querySelector('.scroll-top');

  function toggleScrollTop() {
    if (scrollTopBtn) {
      window.scrollY > 100 ? scrollTopBtn.classList.add('active') : scrollTopBtn.classList.remove('active');
    }
  }

  if (scrollTopBtn) {
    scrollTopBtn.addEventListener('click', (e) => {
      e.preventDefault();
      window.scrollTo({
        top: 0,
        behavior: 'smooth'
      });
    });
  }

  /**
   * Animation on scroll init
   */
  function aosInit() {
    if (!window.AOS) return;
    window.AOS.init({
      duration: 600,
      easing: 'ease-in-out',
      once: true,
      mirror: false
    });
  }

  /**
   * Init typed.js
   */
  const typed = document.querySelector('.typed');
  if (typed && window.Typed) {
    let typedStrings = typed.getAttribute('data-typed-items').split(',');
    new window.Typed('.typed', {
      strings: typedStrings,
      loop: true,
      typeSpeed: 100,
      backSpeed: 50,
      backDelay: 2000
    });
  }

  /**
   * Init swiper sliders
   */
  function initSwiper() {
    if (!window.Swiper) return;
    document.querySelectorAll(".init-swiper").forEach(swiperEl => {
      const config = JSON.parse(swiperEl.querySelector(".swiper-config").innerHTML.trim());
      if (swiperEl.classList.contains("swiper-tab")) {
        initSwiperWithCustomPagination(swiperEl, config);
      } else {
        const swiper = new window.Swiper(swiperEl, config);
        swiperEl.addEventListener('keydown', event => {
          if (event.key === ' ' && swiper.pagination?.bullets.includes(event.target) &&
              event.target.matches('[role="button"]:not(button)')) {
            // Swiper's A11y handler already clicks the bullet. Only cancel Space's scroll.
            event.preventDefault();
          }
        });
      }
    });
  }

  /**
   * Initiate glightbox
   */
  if (window.GLightbox) {
    window.GLightbox({ selector: '.glightbox' });
  }

  /**
   * Correct scrolling for hash links
   */
  function correctHashScroll() {
    if (window.location.hash) {
      const section = document.querySelector(window.location.hash);
      if (section) {
        setTimeout(() => {
          const scrollMarginTop = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
          const headerSpace = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
          const reducePolicyMotion = document.querySelector('.privacy-document')
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          window.scrollTo({
            top: section.offsetTop - Math.max(scrollMarginTop, headerSpace),
            behavior: reducePolicyMotion ? 'instant' : 'smooth'
          });
        }, 100);
      }
    }
  }

  /**
   * Navmenu scrollspy
   */
  const navmenuLinks = document.querySelectorAll('.navmenu a');

  function navmenuScrollspy() {
    navmenuLinks.forEach(link => {
      if (!link.hash) return;
      const section = document.querySelector(link.hash);
      if (!section) return;
      const position = window.scrollY + 200;
      if (position >= section.offsetTop && position <= (section.offsetTop + section.offsetHeight)) {
        document.querySelectorAll('.navmenu a.active').forEach(i => i.classList.remove('active'));
        link.classList.add('active');
      } else {
        link.classList.remove('active');
      }
    });
  }

  /**
   * Throttled scroll handler
   */
  let scrolling = false;
  window.addEventListener('scroll', () => {
    if (!scrolling) {
      window.requestAnimationFrame(() => {
        toggleScrolled();
        toggleScrollTop();
        navmenuScrollspy();
        scrolling = false;
      });
      scrolling = true;
    }
  });

  /**
   * Unified on load
   */
  window.addEventListener('load', () => {
    toggleScrolled();
    toggleScrollTop();
    aosInit();
    initSwiper();
    navmenuScrollspy();
    correctHashScroll();
  });

})();
