FROM php:8.3-apache

# Install ekstensi pdo_mysql dan aktifkan mod_rewrite + headers
RUN docker-php-ext-install pdo_mysql \
    && a2enmod rewrite headers

# Izinkan .htaccess di /var/www/html
RUN sed -i '/<Directory \/var\/www\/>/,/<\/Directory>/ s/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf

WORKDIR /var/www/html

COPY . /var/www/html

EXPOSE 80
